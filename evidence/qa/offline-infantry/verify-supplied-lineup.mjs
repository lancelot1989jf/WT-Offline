// Component integration with a synthetic entitlement name. It uses no installed entitlement.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {emptyBlock,encodeBlk,findBlock,findParam,setParam} from '@wto/blk';
import {discoverMods} from '@wto/mods';
import {AccountStore} from './apps/server/src/accounts/account-store.ts';
import {BattleEconomy,ExpEvent} from './apps/server/src/battle/battle-economy.ts';
import {BattleMatchmaker} from './apps/server/src/battle/battle-matchmaker.ts';
import {BattleSessionStore} from './apps/server/src/battle/battle-session-store.ts';
import {BattleStreaks} from './apps/server/src/battle/battle-streaks.ts';
import {finishBattleAction} from './apps/server/src/char/actions/battle-actions.ts';
import {CrewSkillCatalogue} from './apps/server/src/crew/crew-skill-rules.ts';
import {battleEconomy} from './apps/server/src/game-data/datasets/battle-economy.ts';
import {battleSpawnRules} from './apps/server/src/game-data/datasets/battle-spawn-rules.ts';
import {battleStreaks} from './apps/server/src/game-data/datasets/battle-streaks.ts';
import {crewSkillData} from './apps/server/src/game-data/datasets/crew-skills.ts';
import {DatasetCache} from './apps/server/src/game-data/datasets/dataset-cache.ts';
import {itemCatalogue} from './apps/server/src/game-data/datasets/item-catalogue.ts';
import {multiplayerMissions} from './apps/server/src/game-data/datasets/multiplayer-missions.ts';
import {researchEfficiency} from './apps/server/src/game-data/datasets/research-efficiency.ts';
import {shopCountries} from './apps/server/src/game-data/datasets/shop-countries.ts';
import {vehicleCatalogue} from './apps/server/src/game-data/datasets/vehicle-catalogue.ts';
import {GameFiles} from './apps/server/src/game-data/game-files.ts';
import {GameModes} from './apps/server/src/game-modes/game-modes.ts';
import {catalogueWithInfantryEvents} from './apps/server/src/game-modes/infantry-events.ts';
import {ItemCatalogue} from './apps/server/src/items/item-catalogue.ts';
import {battleQueueRequests} from './apps/server/src/matching/battle-queue-requests.ts';
import {ServerModRuntime} from './apps/server/src/mods/server-mod-runtime.ts';
import {setUpProfiles} from './apps/server/src/profiles-setup.ts';
import {recordEntitlementPurchase} from './apps/server/src/profile/profile-entitlements.ts';
import {serverTimeNow,TICKS_PER_HOUR} from './apps/server/src/profile/server-time.ts';
import {ResearchEfficiency} from './apps/server/src/research/research-efficiency.ts';
import {loadTuning} from './apps/server/src/tuning/tuning.ts';

const tmp=process.argv[2],game=join(tmp,'game'),data=join(tmp,'component-'+randomBytes(4).toString('hex'));
const mod=discoverMods('mods').mods.find(m=>m.manifest.id==='wtoffline.offline-infantry');
const actual=new GameFiles(game),d=new DatasetCache(data,actual,()=>{});
const modes=d.load(multiplayerMissions),vehicles=d.load(vehicleCatalogue),countries=d.load(shopCountries),rules=d.load(battleSpawnRules);
const runtime=await ServerModRuntime.load({mods:[mod],gameFolder:game,dataFolder:data,port:27419,report:()=>{}});
const gameModes=new GameModes(modes,countries,()=>{},17,
  catalogueWithInfantryEvents(runtime.infantryEvents,modes,vehicles,countries,p=>actual.hasNonEmptyFile(p),()=>{}));
const tuning=loadTuning(data,()=>{},[mod]);
const economy=new BattleEconomy(d.load(battleEconomy),tuning.battleEconomy,{silverLions:1,researchPoints:1},new Set());
const sessions=new BattleSessionStore(8);
const matchmaker=new BattleMatchmaker(gameModes,vehicles,sessions,tuning.battle,rules,new Map(),undefined);
const accounts=new AccountStore(data);
const registration=accounts.register('infantry-component','synthetic-only','Infantry QA');
assert.equal(registration.kind,'registered');
const user=registration.account;
const {profiles,research,equipment,repair}=setUpProfiles(data,actual,d,tuning);
const entitlement='synthetic_local_test_only', launches=[];
const queue=new Map(battleQueueRequests({gameModes,profiles,matchmaker,sessions,economy,infantryEntitlements:[entitlement],
  notifyLaunch:(_id,message)=>launches.push(message)}));
const account={authenticatedUserId:()=>user.userId,note:()=>{}};
const enqueue=country=>queue.get('match.enqueue')({params:{game_mode_id:80001,players:{[user.userId]:{country}}}},account);
const next=()=>new Promise(resolve=>setImmediate(resolve));
assert.equal(enqueue('ussr').error,'AUTH_REQ_ERROR');
profiles.update(user.userId,p=>{
  recordEntitlementPurchase(p,entitlement);
  setParam(findBlock(findBlock(p,'entitlementsInfo'),entitlement),'expiredTime',{type:'int64',value:serverTimeNow()-TICKS_PER_HOUR});
});
assert.equal(enqueue('ussr').error,'AUTH_REQ_ERROR');
profiles.update(user.userId,p=>
  setParam(findBlock(findBlock(p,'entitlementsInfo'),entitlement),'expiredTime',{type:'int64',value:serverTimeNow()+TICKS_PER_HOUR}));
assert.equal(enqueue('germany').error,'BAD_PARAMS');
assert.deepEqual(enqueue('usa'),{});
queue.get('match.leave_queue')({params:{}},account);
await next();
assert.equal(launches.length,0);
let settlements=0;
const action=finishBattleAction({accounts,profiles,research,equipment,repair,
  crew:new CrewSkillCatalogue(d.load(crewSkillData)),items:new ItemCatalogue(d.load(itemCatalogue),tuning.limits.itemPiecesPerPurchase)},
{sessions,economy,streaks:new BattleStreaks(d.load(battleStreaks),vehicles,economy),supportPlanes:new Set(),
  efficiency:new ResearchEfficiency(d.load(researchEfficiency),research.techTree),onAfterSettle:()=>{settlements++;}});
const supplied=[];
const p=(block,name,type,value)=>setParam(block,name,{type,value});
const field=(block,name)=>findParam(block,name)?.value.value;
const wire=(root,key)=>root.b.find(e=>e[0]===key)?.[1];
const progress=profile=>Buffer.from(encodeBlk({...profile,blocks:profile.blocks.filter(b=>b.name!=='userlogs')}));
const toWire=blk=>({p:blk.params.map(({name,value})=>[name,{string:'t',int:'i',real:'r',bool:'b'}[value.type],value.value]),
  b:blk.blocks.map(child=>[child.name,toWire(child)])});
for(const [country,unit,playerTeam,outcome] of [['ussr','ak_12',1,'win'],['usa','m4a1',2,'lose'],['usa','m4a1',2,'running']]){
  assert.deepEqual(enqueue(country),{}); await next();
  const {battle,mission,lobby}=launches.shift();
  assert.equal(battle.providedUnit,unit);assert.deepEqual(battle.extraBattleSlots.map(s=>s.unitName),[unit]);
  assert.equal(battle.selectedSlot,undefined);assert.equal(battle.backups,undefined);
  assert.deepEqual(lobby.country_allies,['country_ussr']);assert.deepEqual(lobby.country_axis,['country_usa']);
  for(const [key,type,value] of [['useHumanBots','b',true],['loadExtraNavMeshes','t','human'],['customHUD','t','infantryMission'],
    ['scoreTicketBleed','i',30],['maxRespawns','i',-2],['maxPlayers','i',2],['maxBots','i',1]]){
    assert.deepEqual(mission.p.find(e=>e[0]===key),[key,type,value]);
  }
  const bots=wire(wire(mission,'customRules'),'customBots');
  assert.deepEqual(bots.p.find(e=>e[0]==='wtoPlayerTeam'),['wtoPlayerTeam','t',String(playerTeam)]);
  assert.deepEqual(wire(bots,'allowedHumans'),toWire(modes.missions.kivu_infdom.infantry.allowedHumans));
  const report=emptyBlock();p(report,'sessionId','string',battle.sessionId);p(report,'outcome','string',outcome);p(report,'sessionEnd','real',60);
  const lives=emptyBlock('lives'),life=emptyBlock('life'),events=emptyBlock('events');
  p(life,'unit','string',unit);p(life,'end','real',60);lives.blocks.push(life);
  for(const event of [ExpEvent.KILL_HUMAN,ExpEvent.CAPTURE_ZONE]){
    const item=emptyBlock('e');p(item,'unit','string',unit);p(item,'time','real',45);
    p(item,'code','int',event);p(item,'expClass','string','exp_human');events.blocks.push(item);
  }
  report.blocks.push(lives,events);
  const before=progress(profiles.profileOf(user.userId));
  for(let attempt=0;attempt<2;attempt++)assert.equal(action({userId:user.userId,payload:report}).kind,'data');
  const after=profiles.profileOf(user.userId);assert.deepEqual(progress(after),before);
  const rows=findBlock(after,'userlogs').blocks.filter(row=>field(row,'roomId')===BigInt('0x'+battle.sessionId));
  assert.equal(rows.length,1);
  const body=findBlock(rows[0],'body'),debrief=findBlock(body,'wtoDebriefing');
  assert.equal(field(body,'win'),outcome==='win');
  assert.equal(field(debrief,'numCaptures'),1);assert.equal(field(debrief,'numHumanKills'),1);
  assert.equal(field(body,'wpEarned'),0);assert.equal(field(body,'xpEarned'),0);
  supplied.push({country,unit,playerTeam,outcome,results:rows.length});
}
assert.equal(settlements,supplied.length);
console.log(JSON.stringify({syntheticEligibility:true,unentitledDenied:true,expiredDenied:true,disabledCountryDenied:true,
  cancelledQueue:true,supplied,settlements,sourceBotEntries:modes.missions.kivu_infdom.infantry.allowedHumans.blocks.length}));
