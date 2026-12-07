// Run from the repository root with Node 24: node --input-type=module - /path/to/lab < evidence/qa/offline-infantry/verify-loopback.mjs
import assert from 'node:assert/strict';
import {createCipheriv,createPublicKey,constants,publicEncrypt,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,readFileSync,symlinkSync} from 'node:fs';
import {connect,createServer} from 'node:net';
import {join} from 'node:path';
import {decodeBlk,emptyBlock,encodeBlk,findBlock,findParam,setParam} from '@wto/blk';
import {discoverMods,resolveModLoadOrder} from '@wto/mods';
import {AccountStore} from './apps/server/src/accounts/account-store.ts';
import {ExpEvent} from './apps/server/src/battle/battle-economy.ts';
import {decodeRequestPayload} from './apps/server/src/char/char-payload.ts';
import {GameFiles} from './apps/server/src/game-data/game-files.ts';
import {multiplayerMissions} from './apps/server/src/game-data/datasets/multiplayer-missions.ts';
import {PacketReader,encodePacket} from './apps/server/src/matching/matching-frame.ts';
import {MessageKind,REQUEST_TYPE,decodeMessage,encodeMessage} from './apps/server/src/matching/matching-message.ts';
import {EnvelopeReader,sealEnvelope} from './apps/server/src/matching/session-crypto/encrypted-envelope.ts';
import {startServer} from './apps/server/src/server.ts';

const tmp=process.argv[2],base=join(tmp,'game'),modRoot=join(tmp,'mods');
const candidate='wtoffline.offline-infantry', id=80001;
const discovered=discoverMods(modRoot);
assert.deepEqual(discovered.errors,[]);
const names=discovered.mods.map(m=>m.manifest.id).filter(id=>id!==candidate);
const metrics={scenarios:{},battles:[],rejected:{},regression:[],missed:[]};
const gameFiles=new GameFiles(base);
const source={readBlk:(pack,file)=>gameFiles.pack(pack).readBlk(file),listFiles:pack=>gameFiles.pack(pack).paths()};
const mission=multiplayerMissions.extract(source).missions.kivu_infdom;
assert.equal(mission.infantry.allowedHumans.blocks.length,6);
const missing=multiplayerMissions.extract({...source,listFiles:pack=>source.listFiles(pack).filter(m=>m!==mission.path)});
assert.equal(missing.missions.kivu_infdom,undefined);
metrics.missed.push('missing optional Kivu mission');
const toWire=blk=>({p:blk.params.map(({name,value})=>[name,{string:'t',int:'i',real:'r',bool:'b'}[value.type],value.value]),b:blk.blocks.map(c=>[c.name,toWire(c)])});
const child=(root,name)=>root.b.find(row=>row[0]===name)?.[1];
const field=(root,name)=>root.p.find(row=>row[0]===name);
const val=(root,name)=>findParam(root,name)?.value.value;
const snapshot=(folder,uid)=>decodeBlk(readFileSync(join(folder,'saves',uid,'profile.blk')));
function progressOnly(profile){
  return Buffer.from(encodeBlk({...profile,blocks:profile.blocks.filter(b=>b.name!=='userlogs')}));
}
const request=(reqId,name,params)=>encodePacket(encodeMessage({kind:MessageKind.Request,json:{id:reqId,type:REQUEST_TYPE,data:{name,data:params}}}));

async function newPort(){
  const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening');
  const {port}=server.address(); await new Promise(resolve=>server.close(resolve));return port;
}

async function matchClient(port,auth){
  const connected=connect(port,'127.0.0.1');
  connected.setTimeout(8000,()=>connected.destroy(new Error('Matching timeout')));
  const secret=randomBytes(16), inbox=[], waiting=[];
  const envelopes=new EnvelopeReader(secret), packets=new PacketReader();
  connected.on('data',data=>{
    for(const decoded of envelopes.push(data)){
      packets.append(decoded);let packet;
      while((packet=packets.next())){
        const msg=decodeMessage(packet.payload).json;
        const matched=waiting.findIndex(w=>w.cond(msg));
        if(matched>=0)waiting.splice(matched,1)[0].resolve(msg);
        else inbox.push(msg);
      }
    }
  });
  connected.on('error',error=>{ for(const item of waiting.splice(0))item.reject(error);});
  const next=cond=>new Promise((resolve,reject)=>{
    const found=inbox.findIndex(cond);
    if(found>=0)resolve(inbox.splice(found,1)[0]);else waiting.push({cond,resolve,reject});
  });
  await once(connected,'connect');
  const publicKey=createPublicKey(readFileSync('./apps/server/src/matching/session-crypto/local-matching-server.key.pem'));
  const sealed=publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_PADDING},Buffer.from(JSON.stringify({session_key_evp:secret.toString('base64'),chard_token:auth.token})));
  const nonce=randomBytes(12), cipher=createCipheriv('aes-128-gcm',secret,nonce);
  const encryptedJwt=Buffer.concat([nonce,cipher.update(auth.jwt,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
  connected.write(request(1,'mlogin.login',{user_id:auth.user_id,login:sealed.toString('base64'),auth_jwt_enc:encryptedJwt}));
  await next(m=>m.id===1);
  let seq=1;
  function send(commands){
    const frames=[], replies=[];
    for(const [name,params] of commands){const number=++seq;frames.push(request(number,name,params));replies.push(next(m=>m.id===number).then(m=>m.data.data));}
    connected.write(sealEnvelope(secret,Buffer.concat(frames)));
    return Promise.all(replies);
  }
  return {
    send,
    ask:async (name,params={})=>(await send([[name,params]]))[0],
    launch:()=>next(m=>m.data?.data?.from==='wto_battle'&&m.data.data.func==='launch').then(m=>m.data.data),
    launchPending:()=>inbox.some(m=>m.data?.data?.from==='wto_battle'&&m.data.data.func==='launch'),
    close:()=>connected.destroy()
  };
}

async function run(scenario,folder,active,expected){
  const data=join(tmp,'live-data-'+scenario+'-'+randomBytes(3).toString('hex'));
  const port=await newPort(),endpoint='http://127.0.0.1:'+port;
  const authStore=new AccountStore(data);
  const account=authStore.register('infantry-qa','synthetic-password','Infantry QA');
  assert.equal(account.kind,'registered');
  const {enabledMods,issues}=resolveModLoadOrder(discovered.mods,{order:active,enabled:Object.fromEntries(active.map(id=>[id,true]))},'2.61.0.58');
  assert(issues.every(issue=>issue.severity==='info'&&issue.kind==='pack-blk-shared-target'&&issue.detail.includes('lang/menu.csv')));
  if(issues.length)metrics.sharedLocalization=issues.length;
  const lines=[];
  const server=await startServer({gameFolder:folder,dataFolder:data,port,mods:enabledMods,report:line=>lines.push(line),loggingEnabled:false});
  let client;
  try {
    assert.equal((await fetch(endpoint+'/_wto/health')).status,200);
    const signIn=await fetch(endpoint+'/login.php',{method:'POST',body:new URLSearchParams({login:'infantry-qa',password:'synthetic-password',v:'2'})});
    const auth=await signIn.json(); assert.equal(auth.status,'OK');
    client=await matchClient(port,auth);
    const digest=await client.ask('wtmm_static.fetch_game_modes_digest');
    assert.equal(digest.modes.length,expected);
    assert.equal(digest.modes.includes(id),expected===20);
    if(expected===19) {
      assert.equal((await client.ask('match.enqueue',{game_mode_id:id,players:{[auth.user_id]:{country:'usa'}}})).error,'UNKNOWN_GAME_MODE');
      if(scenario==='missing-map')assert(lines.some(line=>line.includes('missing infantry content or map')));
    }
    metrics.scenarios[scenario]={health:200,modes:digest.modes.length,registered:digest.modes.includes(id)};
    if(scenario==='off') {
      for(const game_mode_id of [1,3]){
        const opening=client.launch();
        assert.deepEqual(await client.ask('match.enqueue',{game_mode_id,players:{[auth.user_id]:{country:'usa'}}}),{});
        const launch=await opening; assert.equal(launch.lobby.game_mode_id,game_mode_id);
        assert.equal(launch.battle.providedUnit,undefined);metrics.regression.push(game_mode_id);
      }
    }
    if(expected!==20||scenario==='combo')return;
    const bundle=await client.ask('match.fetch_game_modes_info',{asString:true,byId:[id]});
    const [entry]=JSON.parse(bundle.modes_str);
    assert.equal(entry.reqFeature,'HumanEventAccess');
    assert.equal(entry.requireCrafts,false);assert.deepEqual(entry.teamA.requiredCrafts,[]);assert.deepEqual(entry.teamB.requiredCrafts,[]);
    assert.deepEqual(Object.keys(entry.mission_decl.missions_list),['kivu_infdom']);
    const queue=country=>({game_mode_id:id,players:{[auth.user_id]:{country,slots:{['country_'+country]:0}}}});
    metrics.rejected.country=(await client.ask('match.enqueue',queue('germany'))).error;assert.equal(metrics.rejected.country,'BAD_PARAMS');
    await client.send([['match.enqueue',queue('usa')],['match.leave_queue',{}]]);
    await new Promise(resolve=>setTimeout(resolve,130));assert.equal(client.launchPending(),false);
    metrics.rejected.pendingCancelled=true;
    for(const [country,unit,team,outcome] of [['ussr','ak_12',1,'win'],['usa','m4a1',2,'lose'],['usa','m4a1',2,'running']]){
      const opening=client.launch();
      assert.deepEqual(await client.ask('match.enqueue',queue(country)),{});
      const launch=await opening, root=launch.mission, combat=launch.battle;
      assert.equal(combat.country,'country_'+country);assert.equal(combat.providedUnit,unit);
      assert.deepEqual(combat.extraBattleSlots.map(slot=>slot.unitName),[unit]);assert.equal(combat.backups,undefined);
      assert.equal(combat.selectedSlot,undefined);
      assert.deepEqual(launch.lobby.country_allies,['country_ussr']);assert.deepEqual(launch.lobby.country_axis,['country_usa']);
      assert.deepEqual(field(root,'maxBots'),['maxBots','i',1]);assert.deepEqual(field(root,'maxPlayers'),['maxPlayers','i',2]);
      assert.deepEqual(field(root,'maxRespawns'),['maxRespawns','i',-2]);
      assert.deepEqual(field(root,'scoreTicketBleed'),['scoreTicketBleed','i',30]);
      assert.deepEqual(field(root,'customHUD'),['customHUD','t','infantryMission']);
      assert.deepEqual(field(root,'loadExtraNavMeshes'),['loadExtraNavMeshes','t','human']);
      assert.deepEqual(field(root,'useHumanBots'),['useHumanBots','b',true]);
      assert.deepEqual(field(child(root,'allowedUnitTypes'),'isHumansAllowed'),['isHumansAllowed','b',true]);
      const bots=child(child(root,'customRules'),'customBots');
      assert.deepEqual(field(bots,'wtoPlayerTeam'),['wtoPlayerTeam','t',String(team)]);
      assert.deepEqual(child(bots,'allowedHumans'),toWire(mission.infantry.allowedHumans));
      assert(field(child(root,'ranks'),'max')[2]>=32);
      const before=snapshot(data,auth.user_id);
      const report=emptyBlock();
      const put=(b,fields)=>{for(const [key,[type,value]] of Object.entries(fields))setParam(b,key,{type,value});return b;};
      const str=v=>['string',v],int=v=>['int',v],real=v=>['real',v];
      put(report,{sessionId:str(combat.sessionId),outcome:str(outcome),localTeam:int(team),sessionStart:real(0),sessionEnd:real(80),teamAScore:int(230),teamBScore:int(100)});
      const lives=emptyBlock('lives'),events=emptyBlock('events');
      lives.blocks.push(put(emptyBlock('life'),{unit:str(unit),start:real(0),end:real(29),died:['bool',true]}));
      lives.blocks.push(put(emptyBlock('life'),{unit:str(unit),start:real(32),end:real(80)}));
      events.blocks.push(put(emptyBlock('e'),{unit:str(unit),time:real(41),code:int(ExpEvent.CAPTURE_ZONE),expClass:str('exp_human')}));
      events.blocks.push(put(emptyBlock('e'),{unit:str(unit),time:real(57),code:int(ExpEvent.KILL_HUMAN),expClass:str('exp_human')}));
      report.blocks.push(lives,events);
      async function finish(){
        const res=await fetch(endpoint+'/char-loopback.warthunder.com/',{method:'POST',headers:{action:'cln_wto_finish_battle',uidhint:auth.user_id},body:encodeBlk(report)});
        assert.equal(res.status,200);
        const decoded=decodeRequestPayload(new Uint8Array(await res.arrayBuffer()));
        assert(decoded.blk,decoded.form);
      }
      await finish();await finish();
      const after=snapshot(data,auth.user_id);
      assert.deepEqual(progressOnly(after),progressOnly(before),'progression changed');
      const logs=findBlock(after,'userlogs').blocks.filter(log=>val(log,'roomId')===BigInt('0x'+combat.sessionId));
      assert.equal(logs.length,1);
      const body=findBlock(logs[0],'body'),debrief=findBlock(body,'wtoDebriefing');
      assert.equal(val(body,'win'),outcome==='win');
      assert.equal(val(debrief,'numCaptures'),1);
      assert.equal(val(debrief,'numHumanKills'),1);
      assert.equal(val(body,'wpEarned'),0);assert.equal(val(body,'xpEarned'),0);
      metrics.battles.push({country,unit,team,outcome,captures:1,humanKills:1,logged:logs.length,progressUnchanged:true});
    }
  }finally{
    client?.close();
    await server.close();
  }
}
for(const name of ['copy-only','copy-combo','copy-off']){
  const folder=join(tmp,name);
  for(const resource of ['mis.vromfs.bin','ui','content','lang.vromfs.bin',...(name==='copy-off'?[]:['levels'])]){
    const link=join(folder,resource);
    if(!existsSync(link))symlinkSync(join(base,resource),link);
  }
}
await run('only',join(tmp,'copy-only'),[candidate],20);
await run('combo',join(tmp,'copy-combo'),[...names,candidate],20);
await run('off',join(tmp,'copy-off'),[],19);
await run('missing-map',join(tmp,'copy-off'),[candidate],19);
console.log(JSON.stringify(metrics,null,2));
