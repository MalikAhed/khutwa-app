import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createAppServer} from '../src/server/app-server.mjs';
import {readRuntimeConfig} from '../src/server/runtime-config.mjs';
import {provisionOwner} from '../scripts/owner-account.mjs';
import {getPartQuestionIds} from '../src/domain/question-rewards.js';
import {getSubjectRoadmap} from '../src/data/subject-roadmaps.js';
import {hasFreeLessonPractice} from '../src/domain/free-practice.js';
import {BROWSER_POLICY_SCHEMA,createBrowserPolicyStore,sqliteBrowserDatabase} from '../src/server/browser-policy-store.mjs';
import {DEVICE_SCHEMA} from '../src/server/browser-registration.mjs';

const later={subjectId:'ict',lessonId:'smartphone-operating-systems',partId:'android-features'};
const first={subjectId:'ict',lessonId:'database-management',partId:'access-basics'};
const answer=(part,id)=>({...part,stepId:getPartQuestionIds(part)[0],type:'answer',correct:false,id});
async function fixture(t) {
 const directory=await mkdtemp(path.join(tmpdir(),'khutwa-browser-policy-'));
 const databasePath=path.join(directory,'accounts.sqlite');
 const config=readRuntimeConfig({PORT:'0',LIVE_RELOAD:'0',ACCOUNTS_DATABASE_PATH:databasePath},{root:process.cwd()});
 let app=await createAppServer({root:process.cwd(),config,logger:()=>{}});
 let base=`http://127.0.0.1:${await app.listen()}`;
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 const call=async(route,{cookie='',body,owner,agent,energy=false}={})=>{
   const response=await fetch(base+route,{method:body?'POST':'GET',headers:{Cookie:cookie,...(body?{'Content-Type':'application/json'}:{}),...(owner?{'X-Progress-Owner':owner}:{}),...(agent?{'User-Agent':agent}:{}),...(energy?{'X-Khutwa-Energy':'1'}:{})},...(body?{body:JSON.stringify(body)}:{})});
   return {status:response.status,json:await response.json(),cookie:response.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ')};
 };
 return {call,databasePath,get store(){return app.accountStore;},async restart(){await app.close();app=await createAppServer({root:process.cwd(),config,logger:()=>{}});base=`http://127.0.0.1:${await app.listen()}`;}};
}
const registration=name=>({username:name,phone:({'browser-one':'0591234501','browser-two':'0591234502','browser-three':'0591234503'})[name] ?? '0591234504',password:'Policy123',curriculum:'gaza',path:'scientific'});

test('the authenticated owner can restore sessions and read progress on any browser',async t=>{
 const f=await fixture(t);
 const credentials={identifier:'test-owner',password:'Policy123'};
 await provisionOwner({databasePath:f.databasePath,username:credentials.identifier,password:credentials.password});
 const account=await f.store.authenticate(credentials.identifier,credentials.password);
 for (const kind of ['computer','phone']) assert.equal(f.store.claimDevice(account.id,{kind,tokenHash:'prior-'+kind}),true);
 const sessions=[];
 for (const agent of ['Desktop Browser One','Desktop Browser Two','iPhone Browser One','iPhone Browser Two']) {
   const signed=await f.call('/api/auth/sign-in',{agent,body:credentials});
   assert.equal(signed.status,200);
   assert.equal(signed.json.account.isOwner,true);
   sessions.push({agent,cookie:signed.cookie});
 }
 for (const {agent,cookie} of sessions) {
   const restored=await f.call('/api/auth/session',{agent,cookie});
   assert.equal(restored.json.account.id,account.id);
   assert.equal((await f.call('/api/progress',{agent,cookie,owner:`account:${account.id}`})).status,200);
 }
 const invalid=await f.call('/api/auth/sign-in',{body:{...credentials,password:'wrong'}});
 assert.equal(invalid.status,401);
});

test('the same browser can register distinct accounts concurrently and after restart',async t=>{
 const f=await fixture(t);
 const preflight=await f.call('/api/auth/session');
 assert.equal(preflight.status,200);
 assert.deepEqual(preflight.json,{account:null});
 assert.match(preflight.cookie,/^tawjihi_device=[A-Za-z0-9_-]{43}$/);
 const register=name=>f.call('/api/auth/register',{cookie:preflight.cookie,body:registration(name)});
 const results=await Promise.all(['browser-one','browser-two'].map(register));
 assert.deepEqual(results.map(x=>x.status),[201,201]);
 assert.notEqual(results[0].json.account.id,results[1].json.account.id);
 assert.ok(results.every(x=>x.cookie.includes(preflight.cookie)));
 const db=new DatabaseSync(f.databasePath);
 try {
   const devices=db.prepare('SELECT account_id, token_hash FROM account_devices ORDER BY account_id').all();
   assert.equal(devices.length,2);
   assert.notEqual(devices[0].account_id,devices[1].account_id);
   assert.equal(devices[0].token_hash,devices[1].token_hash);
 } finally { db.close(); }
 await f.call('/api/auth/sign-out',{cookie:results[0].cookie,body:{}});
 await f.restart();
 const status=await f.call('/api/auth/registration-status',{cookie:preflight.cookie});
 assert.deepEqual(status,{status:200,json:{status:'available'},cookie:''});
 assert.equal((await register('browser-three')).status,201);
 for (const {json:{account}} of results) {
   const credentials={identifier:account.username,password:'Policy123'};
   const signIn=await f.call('/api/auth/sign-in',{cookie:preflight.cookie,body:credentials});
   assert.equal(signIn.status,200);
   assert.equal(signIn.json.account.id,account.id);
   const otherComputer=await f.call('/api/auth/sign-in',{body:credentials});
   assert.equal(otherComputer.status,403);
   assert.equal(otherComputer.json.status,'device-limit');
 }
});

test('shared browser signup keeps identifier checks and registration rate limiting',async t=>{
 const f=await fixture(t);
 const cookie=(await f.call('/api/auth/session')).cookie;
 const register=body=>f.call('/api/auth/register',{cookie,body});
 const original=registration('browser-one');
 assert.equal((await register(original)).status,201);
 const duplicateName=await register({...registration('browser-two'),username:original.username});
 assert.equal(duplicateName.status,409);
 assert.equal(duplicateName.json.field,'username');
 const duplicatePhone=await register({...registration('browser-two'),phone:original.phone});
 assert.equal(duplicatePhone.status,409);
 assert.equal(duplicatePhone.json.field,'phone');
 for (let attempt=0;attempt<5;attempt++) assert.equal((await register({})).status,422);
 const throttled=await register(registration('browser-two'));
 assert.equal(throttled.status,429);
 assert.equal(throttled.json.status,'rate-limited');
});

test('seven browser energy points are shared across accounts, with free lessons and paid access exempt',async t=>{
 const f=await fixture(t),actors=[];
 const device=(await f.call('/api/auth/session')).cookie;
 for(const name of ['browser-one','browser-two']) {
   const created=await f.call('/api/auth/register',{cookie:device,body:registration(name)});
   assert.equal(created.status,201);
   await f.call('/api/auth/sign-out',{cookie:created.cookie,body:{}});
   const signed=await f.call('/api/auth/sign-in',{cookie:device,body:{identifier:name,password:'Policy123'}});
   assert.equal(signed.status,200);
   actors.push({cookie:signed.cookie,owner:`account:${signed.json.account.id}`,id:signed.json.account.id});
 }
 const request=(actor,body)=>f.call('/api/progress',{...actor,body,energy:true});
 assert.equal((await request(actors[0],{...answer(later,'invalid-question'),stepId:'missing'})).status,422);
 assert.equal((await request(actors[0])).json.resources.energy,7,'invalid answers release their reservation');
 for(let n=0;n<2;n++) assert.equal((await request(actors[0],answer(later,`initial-attempt-${n}`))).status,200);
 assert.equal((await request(actors[1])).json.resources.energy,5,'switching accounts retains the remaining browser balance');
 const legacy=await f.call('/api/progress',actors[1]);
 assert.equal(legacy.json.resources.hearts,5,'older tabs receive the same browser balance');
 const duplicate=answer(later,'shared-concurrent-retry');
 const replays=await Promise.all([request(actors[1],duplicate),request(actors[1],duplicate)]);
 assert.deepEqual(replays.map(result=>result.status),[200,200]);
 assert.equal((await request(actors[0])).json.resources.energy,4,'a concurrent retry spends only one browser energy point');
 const results=await Promise.all(Array.from({length:12},(_,n)=>request(actors[n%2],answer(later,`shared-attempt-${n}`))));
 assert.equal(results.filter(x=>x.status===200).length,4);
 assert.equal(results.filter(x=>x.status===429).length,8);
 for(const actor of actors)assert.equal((await request(actor)).json.resources.energy,0);
 const index=results.findIndex(x=>x.status===200);
 assert.equal((await request(actors[index%2],answer(later,`shared-attempt-${index}`))).status,200,'accepted retries remain valid at zero');
 const changed=await request(actors[index%2],{...answer(later,`shared-attempt-${index}`),correct:true});
 assert.equal(changed.status,409);
 for(let n=0;n<12;n++)assert.equal((await request(actors[n%2],answer(first,`free-practice-${n}`))).status,200);
 assert.equal((await request(actors[0])).json.resources.energy,0,'free lessons never refill or debit the shared allowance');
 await f.restart();
 assert.equal((await request(actors[1])).json.resources.energy,0,'browser quota survives a server restart');
 await provisionOwner({databasePath:f.databasePath,username:'policy-owner',password:'Policy123'});
 const owner=await f.call('/api/auth/sign-in',{body:{identifier:'policy-owner',password:'Policy123'}});
 assert.equal(owner.status,200);
 const grant=async (subject,version)=>{
   const result=await f.call(`/api/owner/students/${actors[0].id}/subscription`,{cookie:owner.cookie,body:{
     action:'grant',subscriptionSubjects:[subject],version,requestId:crypto.randomUUID(),
     duration:'permanent',payment:'free',teacherId:null,
   }});
   assert.equal(result.status,200,JSON.stringify(result.json));
 };
 await grant('physics',0);
 const uncovered=await request(actors[0],answer(later,'uncovered-at-zero'));
 assert.equal(uncovered.status,429,'a partial subscriber retains the browser limit in unpurchased subjects');
 assert.equal(uncovered.json.status,'browser-energy-limit');
 assert.equal(uncovered.json.resources.energy,0);
 const legacyLimit=await f.call('/api/progress',{...actors[0],body:answer(later,'legacy-uncovered-at-zero')});
 assert.equal(legacyLimit.status,429);
 assert.equal(legacyLimit.json.status,'browser-heart-limit');
 assert.equal(legacyLimit.json.resources.hearts,0);
 await grant('ict',1);
 for(let n=0;n<9;n++)assert.equal((await request(actors[0],answer(later,`paid-attempt-${n}`))).status,200);
 assert.equal((await request(actors[1])).json.resources.energy,0,'paid answers do not affect free accounts');
 await grant('physics',2);
 assert.equal((await request(actors[0],answer(later,'uncovered-still-zero'))).status,429,'paid study never resets the saved free browser quota');
 const db=new DatabaseSync(f.databasePath);
 db.prepare("UPDATE browser_heart_attempts SET day='2000-01-01'").run();
 db.prepare('UPDATE learner_resources SET refill_at=?').run(Date.now()-86400000*2);
 assert.equal((await request(actors[1])).json.resources.energy,7,'both quotas reset at the server day boundary');
 assert.equal((await request(actors[1],answer(later,'next-day-answer'))).status,200);
 assert.ok(db.prepare('SELECT COUNT(*) AS n FROM subject_progress').get().n>=2,'progress stays separate and intact');
 db.close();
});

test('the first two visible published lessons in each subject cost no energy, including persisted math identities',()=>{
 for(const subjectId of ['ict','mathematics','mathematics-2','physics','chemistry','biology','english','arabic','islamic-education']) {
  const lessons=getSubjectRoadmap(subjectId).units.flatMap(unit=>unit.lessons).filter(lesson=>!lesson.hidden&&!lesson.optional&&lesson.parts.some(part=>part.startStepId));
  for(const [index,lesson] of lessons.entries())assert.equal(hasFreeLessonPractice({subjectId,lessonId:lesson.id}),index<2,`${subjectId}:${lesson.id}`);
  if(subjectId==='mathematics-2')for(const [index,lesson] of lessons.entries())assert.equal(hasFreeLessonPractice({subjectId:'mathematics',lessonId:lesson.id}),index<2);
 }
 assert.equal(hasFreeLessonPractice({subjectId:'ict',lessonId:'course-introduction'}),false);
});

test('the shared browser balance refreshes at midnight in Hebron',async t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(DEVICE_SCHEMA+BROWSER_POLICY_SCHEMA);
 let now=Date.parse('2026-12-02T21:59:59Z');
 const policy=createBrowserPolicyStore(sqliteBrowserDatabase(db),{now:()=>now});
 const tokenHash='shared-browser';
 const reservation=await policy.reserve(tokenHash,1,answer(later,'before-midnight'));
 assert.equal(reservation.day,'2026-12-02');
 assert.equal(await policy.remaining(tokenHash),6);
 now+=1000;
 assert.equal(await policy.remaining(tokenHash),7);
 assert.equal((await policy.reserve(tokenHash,2,answer(later,'after-midnight'))).day,'2026-12-03');
 assert.equal(await policy.remaining(tokenHash),6);
 assert.equal(await policy.remaining(tokenHash,'2026-12-02'),6);
});
