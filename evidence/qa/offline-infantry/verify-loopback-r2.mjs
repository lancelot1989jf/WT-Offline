// Run from the repository root using Node 24 and the temporary test root described in the playtest guide.
import assert from 'node:assert/strict';
import {createCipheriv,createPublicKey,constants,publicEncrypt,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,mkdirSync,readFileSync,symlinkSync} from 'node:fs';
import {connect,createServer} from 'node:net';
import {join} from 'node:path';
import {discoverMods,resolveModLoadOrder} from '@wto/mods';
import {AccountStore} from './apps/server/src/accounts/account-store.ts';
import {GameFiles} from './apps/server/src/game-data/game-files.ts';
import {multiplayerMissions} from './apps/server/src/game-data/datasets/multiplayer-missions.ts';
import {PacketReader,encodePacket} from './apps/server/src/matching/matching-frame.ts';
import {MessageKind,REQUEST_TYPE,decodeMessage,encodeMessage} from './apps/server/src/matching/matching-message.ts';
import {EnvelopeReader,sealEnvelope} from './apps/server/src/matching/session-crypto/encrypted-envelope.ts';
import {startServer} from './apps/server/src/server.ts';

const tmp=process.argv[2],base=join(tmp,'game'),modRoot=join(tmp,'mods');
const candidate='wtoffline.offline-infantry', id=80001, combinedId=80002;
const discovered=discoverMods(modRoot);
assert.deepEqual(discovered.errors,[]);
const names=discovered.mods.map(m=>m.manifest.id).filter(id=>id!==candidate);
const metrics={scenarios:{},rejected:{},regression:[],missed:[]};
const gameFiles=new GameFiles(base);
const source={readBlk:(pack,file)=>gameFiles.pack(pack).readBlk(file),listFiles:pack=>gameFiles.pack(pack).paths()};
const mission=multiplayerMissions.extract(source).missions.kivu_infdom;
assert.equal(mission.infantry.allowedHumans.blocks.length,6);
const missing=multiplayerMissions.extract({...source,listFiles:pack=>source.listFiles(pack).filter(m=>m!==mission.path)});
assert.equal(missing.missions.kivu_infdom,undefined);
metrics.missed.push('missing optional Kivu mission');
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
    const registered = expected === 21;
    assert.equal(digest.modes.includes(id), registered);
    assert.equal(digest.modes.includes(combinedId), registered);
    if(!registered) {
      assert.equal((await client.ask('match.enqueue',{game_mode_id:id,players:{[auth.user_id]:{country:'usa'}}})).error,'UNKNOWN_GAME_MODE');
      if(scenario.startsWith('missing-'))assert(lines.some(line=>line.includes('missing infantry content or map')));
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
    if(!registered)return;
    const bundle=await client.ask('match.fetch_game_modes_info',{asString:true,byId:[id]});
    const [entry]=JSON.parse(bundle.modes_str);
    assert.equal(entry.reqFeature,'HumanEventAccess');
    assert.equal(entry.requireCrafts,false);
    assert.deepEqual(Object.keys(entry.mission_decl.missions_list),['kivu_infdom']);
    const result=await client.ask('match.enqueue',{game_mode_id:id,players:{[auth.user_id]:{country:'usa'}}});
    assert.equal(result.error,'AUTH_REQ_ERROR');
    const combinedResult = await client.ask('match.enqueue', { game_mode_id: combinedId, players: { [auth.user_id]: { country: 'usa' } } });
    assert.equal(combinedResult.error, 'AUTH_REQ_ERROR');
    assert(lines.some(line=>line.includes('infantry-access:')));
    await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(client.launchPending(),false);
    metrics.rejected[scenario]='AUTH_REQ_ERROR';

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
await run('only',join(tmp,'copy-only'),[candidate],21);
await run('combo',join(tmp,'copy-combo'),[candidate,...names],21);
await run('off',join(tmp,'copy-off'),[],19);
await run('missing-map',join(tmp,'copy-off'),[candidate],19);
const incomplete=join(tmp,'copy-missing-infantry-content');
mkdirSync(join(incomplete,'content'),{recursive:true});
for(const resource of ['char.vromfs.bin','aces.vromfs.bin','gui.vromfs.bin','lang.vromfs.bin','mis.vromfs.bin','ui','levels']){
  if(!existsSync(join(incomplete,resource)))symlinkSync(join(base,resource),join(incomplete,resource));
}
for(const marker of ['infantry.ver','infantry.rq2']){
  if(!existsSync(join(incomplete,'content',marker)))symlinkSync(join(base,'content',marker),join(incomplete,'content',marker));
}
await run('missing-content',incomplete,[candidate],19);
console.log(JSON.stringify(metrics,null,2));
