import test from 'node:test';
import assert from 'node:assert/strict';
import {createOfflineAccess, OFFLINE_ACCESS_KEY, OFFLINE_WINDOW_MS} from '../src/services/offline-access.js';
import {createLearnerSession} from '../src/services/learner-session.js';
const account = {id:'1',username:'learner',accountType:'subscribed',curriculum:'gaza',path:'scientific',isOwner:true};
function setup() {
  const values = new Map();
  const storage = {getItem:key=>values.get(key) ?? null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
  let wall=1800000000000, mono=0;
  const options={storage,wallNow:()=>wall,monotonicNow:()=>mono};
  return {storage,values,options, advance:ms=>{wall+=ms;mono+=ms;},wall:ms=>{wall+=ms;},mono:ms=>{mono+=ms;}};
}
test('cached free identity verification expires after seven days including time closed',()=>{
 const x=setup();const grant=createOfflineAccess(x.options);grant.verify({...account,accountType:'free'},1700000000000);
 x.advance(3*86400000);assert.equal(grant.inspect().allowed,true);
 x.wall(4*86400000);const restarted=createOfflineAccess(x.options);
 assert.equal(restarted.inspect().allowed,false);
 x.wall(-4*86400000);assert.equal(createOfflineAccess(x.options).inspect().allowed,false);
});
test('rollback is sticky across restarts; only server verification unlocks it',()=>{
 const x=setup();const grant=createOfflineAccess(x.options);grant.verify(account,1700000000000);
 x.advance(3600000);grant.inspect();x.wall(-300000);
 assert.equal(grant.inspect().allowed,false);
 x.wall(300000);assert.equal(createOfflineAccess(x.options).inspect().allowed,false);
 grant.verify(account,1700003600000);assert.equal(grant.inspect().allowed,true);
});
test('monotonic elapsed time prevents freezing the phone clock while open',()=>{
 const x=setup();const grant=createOfflineAccess(x.options);grant.verify({...account,accountType:'free'},1700000000000);grant.inspect();
 x.mono(OFFLINE_WINDOW_MS);assert.equal(grant.inspect().allowed,false);
});
test('clock skew on first verification is allowed, minor corrections cannot refund time',()=>{
 const x=setup();const grant=createOfflineAccess(x.options);grant.verify(account,1700000000000);
 x.advance(60000);const first=grant.inspect();x.wall(-30000);
 assert.equal(grant.inspect().allowed,true);assert.ok(grant.inspect().now>=first.now);
 assert.equal(first.now,1700000060000);
});
test('known access expiry caps the lease and no credentials or owner role are cached',()=>{
 const x=setup();const grant=createOfflineAccess(x.options);grant.verify({...account,password:'secret',subscriptionExpiresAt:1700000060000},1700000000000);
 assert.ok(!x.storage.getItem(OFFLINE_ACCESS_KEY).includes('secret'));
 assert.equal(grant.inspect().account.isOwner,undefined);x.advance(60000);assert.equal(grant.inspect().allowed,false);
});
test('unavailable storage and malformed profiles do not grant offline access',()=>{
 assert.equal(createOfflineAccess().inspect().allowed,false);
 const x=setup();x.storage.setItem(OFFLINE_ACCESS_KEY,'{');assert.equal(createOfflineAccess(x.options).inspect().allowed,false);
});
test('HTTP identity survives offline restart but a server rejection revokes it without deleting pending work',async()=>{
 const x=setup();let mode='online';
 const fetchImpl=async()=>{
  if(mode==='offline')throw new Error('offline');
  return {ok:true,status:200,headers:new Headers({Date:new Date(1700000000000).toUTCString()}),json:async()=>({account:mode==='rejected'?null:account})};
 };
 const session=()=>createLearnerSession({apiBase:'/api/auth',offlineAccess:createOfflineAccess(x.options),fetchImpl,onError:()=>{}});
 assert.equal((await session().restoreSession()).status,'signed-in');
 x.values.set('pending-answers','keep');mode='offline';x.advance(10000);
 const resumed=session();assert.equal((await resumed.restoreSession()).status,'offline');assert.equal(resumed.getLearnerProgressOwner(),'account:1');assert.equal(resumed.isOwner(),false);
 mode='rejected';assert.equal((await resumed.restoreSession()).status,'guest');
 mode='offline';assert.equal((await session().restoreSession()).status,'unavailable');assert.equal(x.values.get('pending-answers'),'keep');
});
test('development cached offline responses cannot renew the seven-day window',async()=>{
 const x=setup();const grant=createOfflineAccess(x.options);grant.verify({...account,accountType:'free'},1700000000000);x.advance(OFFLINE_WINDOW_MS);
 const session=createLearnerSession({apiBase:'/api/auth',offlineAccess:grant,fetchImpl:async()=>({ok:true,status:200,headers:new Headers({Date:new Date().toUTCString()}),json:async()=>({account,offline:true})})});
 assert.equal((await session.restoreSession()).status,'unavailable');assert.equal(grant.inspect().allowed,false);
});
test('a late session read cannot resurrect an explicitly signed-out account',async()=>{
 const x=setup();let release;let delayed=false;
 const fetchImpl=async url=>{
  if(url.endsWith('/sign-out'))return {ok:true,status:200,json:async()=>({status:'signed-out'})};
  if(delayed)await new Promise(resolve=>{release=resolve;});
  return {ok:true,status:200,headers:new Headers({Date:new Date(1700000000000).toUTCString()}),json:async()=>({account})};
 };
 const service=createLearnerSession({apiBase:'/api/auth',offlineAccess:createOfflineAccess(x.options),fetchImpl});
 await service.restoreSession();delayed=true;const pending=service.restoreSession();
 await service.signOut();release();await pending;
 assert.equal(service.getAccountType(),'guest');assert.equal(createOfflineAccess(x.options).inspect().allowed,false);
});
test('another tab changing accounts does not authorize this tab with the wrong offline profile',async()=>{
 const x=setup();const grant=createOfflineAccess(x.options);let mode='online', serverAccount=account;
 const createSession=()=>createLearnerSession({apiBase:'/api/auth',offlineAccess:grant,onError:()=>{},fetchImpl:async()=>{
  if(mode==='disconnected')throw new Error('offline');
  return {ok:true,status:200,headers:new Headers({Date:new Date(1700000000000).toUTCString()}),json:async()=>({account:serverAccount,offline:mode==='cached'})};
 }});
 const service=createSession();
 await service.restoreSession();assert.equal(service.getAccessState().allowed,true);
 createOfflineAccess(x.options).verify({...account,id:'other'},1700000000000);
 assert.equal(service.getAccessState().allowed,false);assert.equal(service.getLearnerProgressOwner(),'account:1');
 for(const outage of ['cached','disconnected']){
  mode=outage;
  assert.equal((await service.restoreSession()).status,'unavailable');
  assert.equal(service.getAccessState().allowed,false);assert.equal(service.getLearnerProgressOwner(),'account:1');
 }
 mode='cached';
 assert.equal((await createSession().restoreSession()).status,'unavailable');
 grant.verify(account,1700000000000);serverAccount={...account,id:'other'};
 assert.equal((await service.restoreSession()).status,'unavailable');
 assert.equal(service.getAccessState().allowed,false);
 mode='online';
 assert.equal((await service.restoreSession()).status,'signed-in');
 assert.equal(service.getAccessState().allowed,true);assert.equal(service.getLearnerProgressOwner(),'account:other');
});

test('paid accounts must reconnect weekly for synchronization and updates, with earlier subscription expiry honored',()=>{
 const x=setup();const grant=createOfflineAccess(x.options);const start=1700000000000;
 grant.verify({...account,subscriptionExpiresAt:start+365*86400000},start);
 x.advance(OFFLINE_WINDOW_MS-1);assert.equal(createOfflineAccess(x.options).inspect().allowed,true);
 x.advance(1);assert.equal(createOfflineAccess(x.options).inspect().allowed,false);
 grant.verify(account,start+OFFLINE_WINDOW_MS);assert.equal(grant.inspect().allowed,true);
 const y=setup();const short=createOfflineAccess(y.options);short.verify({...account,subscriptionExpiresAt:start+86400000},start);
 y.advance(86400000);assert.equal(short.inspect().allowed,false);
});

test('free study requires a real online account check while cached identity and pending work survive outages',async()=>{
 const x=setup();let disconnected=false;
 const fetchImpl=async()=>{
  if(disconnected)throw Error('network unavailable');
  return {ok:true,status:200,headers:new Headers({Date:new Date(1700000000000).toUTCString()}),json:async()=>({account:{...account,accountType:'free'}})};
 };
 const service=createLearnerSession({apiBase:'/api/auth',offlineAccess:createOfflineAccess(x.options),fetchImpl,onError:()=>{}});
 await service.restoreSession();assert.equal(service.getAccessState().allowed,true);
 x.values.set('pending-answers','preserved');disconnected=true;
 assert.equal((await service.restoreSession()).status,'offline');
 assert.equal(service.getAccessState().allowed,false);
 assert.equal(service.getLearnerProgressOwner(),'account:1');
 assert.equal(createOfflineAccess(x.options).inspect().account.accountType,'free');
 disconnected=false;await service.restoreSession();assert.equal(service.getAccessState().allowed,true);
 assert.equal(x.values.get('pending-answers'),'preserved');
});

test('browser disconnect immediately gates free study; successful verification overrides a stale offline hint',async()=>{
 const previous=globalThis.window;const events=new EventTarget();globalThis.window=events;
 try {
  for(const accountType of ['free','subscribed']) {
   const x=setup();const service=createLearnerSession({apiBase:'/api/auth',offlineAccess:createOfflineAccess(x.options),fetchImpl:async()=>({ok:true,status:200,headers:new Headers({Date:new Date(1700000000000).toUTCString()}),json:async()=>({account:{...account,accountType}})})});
   await service.restoreSession();events.dispatchEvent(new Event('offline'));
   assert.equal(service.getAccessState().allowed,accountType==='subscribed');
   events.dispatchEvent(new Event('online'));
   assert.equal(service.getAccessState().allowed,accountType==='subscribed','online event does not verify the free account');
   await service.restoreSession();assert.equal(service.getAccessState().allowed,true);
  }
 } finally {if(previous===undefined)delete globalThis.window;else globalThis.window=previous;}
});


test('selected-subject subscriptions resume offline and gate only unpurchased subjects',async()=>{
 const x=setup();let disconnected=false;
 const service=()=>createLearnerSession({apiBase:'/api/auth',offlineAccess:createOfflineAccess(x.options),onError:()=>{},fetchImpl:async()=>{
  if(disconnected)throw Error('offline');
  return {ok:true,status:200,headers:new Headers({Date:new Date(1700000000000).toUTCString()}),json:async()=>({account:{...account,subscriptionSubjects:['ict','mathematics-2']}})};
 }});
 await service().restoreSession();disconnected=true;
 const resumed=service();assert.equal((await resumed.restoreSession()).status,'offline');
 assert.equal(resumed.getAccessState().allowed,true);
 for(const key of [{subjectId:'ict'},{subjectId:'mathematics',lessonId:'matrices'}]) {
  assert.equal(resumed.hasSuperAccess(key),true);assert.equal(resumed.getAccessState(key).allowed,true);
 }
 assert.equal(resumed.getAccessState({subjectId:'ict',lessonId:'smartphone-operating-systems'}).allowed,true);
 assert.equal(resumed.hasSuperAccess({subjectId:'physics'}),false);
 assert.equal(resumed.getAccessState({subjectId:'physics'}).allowed,true,'subscribers can browse a roadmap to reach free starters');
 for(const lessonId of ['average-change','differentiation-rules'])
  assert.equal(resumed.getAccessState({subjectId:'mathematics',lessonId}).allowed,true,'both unpaid starter lessons work offline');
 assert.equal(resumed.getAccessState({subjectId:'mathematics',lessonId:'trigonometric-derivatives'}).allowed,false,'later unpurchased lessons still require internet');
});

test('a verified reconnect exception survives offline restart, retains scope, and clears after online revocation',async()=>{
 const x=setup(); let disconnected=false, exempt=true;
 const stamp=1700000000000;
 const session=()=>createLearnerSession({apiBase:'/api/auth',offlineAccess:createOfflineAccess(x.options),onError:()=>{},fetchImpl:async()=>{
   if(disconnected) throw Error('offline');
   return {ok:true,status:200,headers:new Headers({Date:new Date(stamp).toUTCString()}),json:async()=>({account:{...account,isOwner:false,subscriptionSubjects:['ict'],offlineReconnectExempt:exempt}})};
 }});
 await session().restoreSession();disconnected=true;x.advance(120*86400000);
 const resumed=session();assert.equal((await resumed.restoreSession()).status,'offline');
 assert.equal(resumed.getAccessState({subjectId:'ict',lessonId:'smartphone-operating-systems'}).allowed,true);
 assert.equal(resumed.getAccessState({subjectId:'mathematics',lessonId:'trigonometric-derivatives'}).allowed,false);
 disconnected=false;exempt=false;await resumed.restoreSession();disconnected=true;x.advance(OFFLINE_WINDOW_MS+1);
 assert.equal((await session().restoreSession()).status,'unavailable');
 const lease=createOfflineAccess(x.options);
 lease.verify({...account,offlineReconnectExempt:true,subscriptionExpiresAt:stamp+4000},stamp);
 x.advance(4001);assert.equal(lease.inspect().allowed,false);
});

test('a free student with an exception can practice free starters offline without acquiring Super',async()=>{
 const x=setup();const grant=createOfflineAccess(x.options);
 grant.verify({...account,accountType:'free',offlineReconnectExempt:true},1700000000000);
 x.advance(60*86400000);
 const service=createLearnerSession({apiBase:'/api/auth',offlineAccess:grant,onError:()=>{},fetchImpl:async()=>{throw Error('offline');}});
 await service.restoreSession();
 assert.equal(service.getAccessState({subjectId:'mathematics',lessonId:'average-change'}).allowed,true);
 assert.equal(service.getAccessState({subjectId:'mathematics',lessonId:'trigonometric-derivatives'}).allowed,false);
 assert.equal(service.hasSuperAccess({subjectId:'mathematics'}),false);
});

test('a verified owner with a reconnect exception retains study access without offline owner privileges',async()=>{
  const clock=setup();
  const lease=createOfflineAccess(clock.options);
  lease.verify({...account,isOwner:true,offlineReconnectExempt:true},1700000000000);
  clock.advance(90*86400000);
  const service=createLearnerSession({apiBase:'/api/auth',offlineAccess:lease,onError:()=>{},fetchImpl:async()=>{throw Error('offline');}});
  assert.equal((await service.restoreSession()).status,'offline');
  assert.equal(service.getAccessState({subjectId:'ict',lessonId:'smartphone-operating-systems'}).allowed,true);
  assert.equal(service.isOwner(),false);
  assert.equal(lease.inspect().account.isOwner,undefined);
});
