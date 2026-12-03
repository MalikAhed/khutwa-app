import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [bundlePath,runtimeModule]=process.argv.slice(2);
if(!bundlePath||!runtimeModule)throw new Error('Usage: node tests/cloudflare-account-policy-runtime.mjs <candidate-bundle.mjs> <miniflare-module-path>');
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(path.resolve(runtimeModule)).href);
import {initializeAccountSchema} from '../src/server/account-schema.mjs';
import {TEACHER_REFERRAL_SCHEMA} from '../src/server/teacher-referral-schema.mjs';
import {getPartQuestionIds} from '../src/domain/question-rewards.js';
import {digestDeviceToken,readCookie} from '../src/server/browser-registration.mjs';
const location={subjectId:'ict',lessonId:'smartphone-operating-systems',partId:'android-features'};
const freeLocation={subjectId:'ict',lessonId:'database-management',partId:'access-basics'};
const freeIds=getPartQuestionIds(freeLocation);
const questionIds=getPartQuestionIds(location);
const source=readFileSync(bundlePath,'utf8');
const {loadSubjectLessonPart}=await import('../src/data/lessons/subject-lesson-registry.js');
const starterSource=(await loadSubjectLessonPart(freeLocation.subjectId,freeLocation.lessonId,freeLocation.partId)).authoringSource;
const laterSource=(await loadSubjectLessonPart(location.subjectId,location.lessonId,location.partId)).authoringSource;
const {parseLessonMarkdown}=await import('../src/markdown/lesson-authoring.js');
const explanationSteps=new Map([...parseLessonMarkdown(starterSource).steps,...parseLessonMarkdown(laterSource).steps].map(step=>[step.id,step]));
const assets={
 '/content/catalog.ba1d0a1e6782f489.json':{lessons:{'ict:smartphone-operating-systems':'lesson.json','ict:database-management':'free.json'}},
 '/lesson.json':{status:'published',parts:[{id:location.partId,stepIds:questionIds}],steps:questionIds.map(id=>({id,type:'mcq',url:`steps/${id}.json`}))},
 '/free.json':{status:'published',parts:[{id:freeLocation.partId,stepIds:freeIds}],steps:freeIds.map(id=>({id,type:'mcq',url:`steps/${id}.json`}))}
};
const mf=new Miniflare(convertV4MiniflareOptions({script:source,modules:true,compatibilityDate:'2026-10-23',compatibilityFlags:['nodejs_compat'],
 d1Databases:{ACCOUNTS:'isolated-accounts'},durableObjects:{AUTH:{className:'Authentication',useSQLite:true},STUDENTS:{className:'StudentProgress',useSQLite:true}},
 serviceBindings:{ASSETS:async request=>new Response(JSON.stringify(/\/catalog\.[a-f0-9]+\.json$/.test(new URL(request.url).pathname)?Object.values(assets)[0]:assets[new URL(request.url).pathname]||explanationSteps.get(new URL(request.url).pathname.match(/^\/steps\/(.*)\.json$/)?.[1])||{}),{headers:{'Content-Type':'application/json'}})}
}));
try {
 const db=await mf.getD1Database('ACCOUNTS');
 const sqlite=new DatabaseSync(':memory:');initializeAccountSchema(sqlite);
 const schema=sqlite.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type DESC").all().map(x=>x.sql+';').join('\n');sqlite.close();
 await db.exec(schema.replaceAll('\n',' '));
 for(const sql of ["ALTER TABLE accounts ADD COLUMN subscription_subjects TEXT","ALTER TABLE accounts ADD COLUMN access_disabled INTEGER NOT NULL DEFAULT 0","ALTER TABLE accounts ADD COLUMN subscription_expires_at TEXT","ALTER TABLE accounts ADD COLUMN version INTEGER NOT NULL DEFAULT 0"])await db.exec(sql);
 await db.exec(TEACHER_REFERRAL_SCHEMA.replaceAll('\n',' '));
 const referralCode='f'.repeat(32);
 await db.prepare('INSERT INTO referral_teachers (code,request_id,name,rate_bps,created_at) VALUES (?,?,?,?,?)')
   .bind(referralCode,crypto.randomUUID(),'Runtime Teacher',1000,new Date().toISOString()).run();
 const ua={computer:'Mozilla/5.0 (X11; Linux x86_64) Chrome/143.0.0.0 Safari/537.36',phone:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1'};
 const request=(path,{agent=ua.computer,cookie='',body,ip='192.0.2.1',owner,energy=false}={})=>mf.dispatchFetch('https://app.test'+path,{method:body?'POST':'GET',headers:{'User-Agent':agent,'CF-Connecting-IP':ip,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...(owner?{'X-Progress-Owner':owner}:{}),...(energy?{'X-Khutwa-Energy':'1'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const cookies=response=>response.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
 const preflight=await request('/api/auth/session');
 assert.equal((await preflight.clone().json()).account,null);
 assert.match(cookies(preflight),/tawjihi_device=/);
 const invitation=await request(`/api/referrals/invitation?code=${referralCode}`);
 assert.equal(invitation.status,200);
 assert.equal((await invitation.json()).teacherName,'Runtime Teacher');
 const registered=await request('/api/auth/register',{cookie:cookies(preflight),body:{username:'runtime-student',phone:'0591234567',password:'Runtime123',curriculum:'gaza',path:'scientific'}});
 assert.equal(registered.status,201,await registered.clone().text());const account=(await registered.json()).account;const computerCookies=cookies(registered);
 assert.match(computerCookies,/tawjihi_device=/);
 const credentials={identifier:'runtime-student',password:'Runtime123'};
 const phone=await request('/api/auth/sign-in',{agent:ua.phone,ip:'192.0.2.2',body:credentials});assert.equal(phone.status,200,await phone.clone().text());
 const denied=await request('/api/auth/sign-in',{ip:'192.0.2.3',body:credentials});assert.equal(denied.status,403);assert.equal((await denied.json()).status,'device-limit');assert.equal(denied.headers.getSetCookie().length,0);
 assert.equal((await request('/api/auth/sign-in',{cookie:computerCookies,body:credentials})).status,200);
 const part={...location,stepId:questionIds[0],correct:false,type:'answer'};
 const owner=`account:${account.id}`;
 const navigationBody=(stepId,id,kind='jump')=>({...location,stepId,id,kind,type:'question-navigation'});
 const initialNavigation=await request('/api/progress',{cookie:computerCookies,owner,body:navigationBody(questionIds[0],'nav-runtime-entry','continue')});
 assert.equal(initialNavigation.status,200,await initialNavigation.clone().text());
 assert.equal((await initialNavigation.json()).resources.navigationRemaining,5);
 const jumps=await Promise.all(questionIds.slice(1,7).map((stepId,n)=>request('/api/progress',{
   cookie:n%2?cookies(phone):computerCookies,owner,body:navigationBody(stepId,`nav-runtime-${n}`)})));
 assert.equal(jumps.filter(response=>response.status===402).length,6);
 assert.equal(jumps.filter(response=>response.status===429).length,0);
 assert.equal((await request('/api/progress',{cookie:computerCookies,owner,body:navigationBody(questionIds[0],'nav-runtime-reentry','enter')})).status,200,'re-entry is unrestricted for every browser');
 const requests=Array.from({length:12},(_,n)=>request('/api/progress',{cookie:n%2?cookies(phone):computerCookies,owner,body:{...part,id:`runtime-heart-${n}`}}));
 const results=await Promise.all(requests);const statuses=results.map(x=>x.status);
 assert.equal(statuses.filter(x=>x===200).length,7,statuses.filter(x=>x===200).length===7 ? undefined : JSON.stringify(await Promise.all(results.map(x=>x.bodyUsed?'consumed':x.clone().text()))));
 assert.equal(statuses.filter(x=>x===429).length,5);
 const legacyState=await request('/api/progress',{cookie:computerCookies,owner});assert.equal((await legacyState.json()).resources.hearts,0);
 const energyState=await (await request('/api/progress',{cookie:computerCookies,owner,energy:true})).json();
 assert.equal(energyState.resources.energy,0);
 assert.equal(typeof energyState.resources.nextEnergyAt,'number');
 assert.equal('hearts' in energyState.resources,false);
 assert.equal((await request('/api/progress',{cookie:computerCookies,owner,body:{type:'super-trial'}})).status,403);
 assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM sessions').first()).count,3,'denied attempts do not retain newly issued sessions');
 const registrationStatus=await request('/api/auth/registration-status',{cookie:computerCookies});
 assert.equal(registrationStatus.status,200);
 assert.equal((await registrationStatus.json()).status,'available');
 const sharedRegistration=await request('/api/auth/register',{cookie:computerCookies,ip:'192.0.2.5',body:{username:'shared-student',phone:'0591234588',password:'Runtime123',curriculum:'gaza',path:'scientific',referralCode}});
 assert.equal(sharedRegistration.status,201,await sharedRegistration.clone().text());
 const sharedId=Number((await sharedRegistration.json()).account.id);
 const sharedOwner=`account:${sharedId}`;
 const sharedCookies=cookies(sharedRegistration);
 assert.equal(readCookie(sharedCookies),readCookie(computerCookies),'signup preserves the browser identity');
 assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM referral_registration_sources WHERE student_id=?').bind(sharedId).first()).count,1);
 const referralStatus=async (cookie,id) => (await (await request(`/api/referrals/claim?accountId=${id}`,{cookie})).json()).status;
 assert.equal(await referralStatus(sharedCookies,sharedId),'unattributed');
 const legacyClaim=await request('/api/referrals/claim',{cookie:computerCookies,body:{accountId:Number(account.id),code:referralCode}});
 assert.equal(legacyClaim.status,404);
 assert.equal(await referralStatus(computerCookies,account.id),'unattributed');
 const confirm=async (cookie,id) => request('/api/referrals/confirm',{cookie,body:{accountId:Number(id),code:referralCode}});
 assert.equal((await confirm(computerCookies,sharedId)).status,409);
 for (let retry=0;retry<2;retry++) {
   const receipt=await confirm(sharedCookies,sharedId);
   assert.equal(receipt.status,200,await receipt.clone().text());
   assert.equal((await receipt.json()).code,referralCode);
 }
 assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM teacher_referrals WHERE student_id=?').bind(sharedId).first()).count,1);
 const used=Number((await db.prepare('SELECT COUNT(*) AS used FROM browser_heart_attempts WHERE token_hash=?').bind(digestDeviceToken(readCookie(computerCookies))).first()).used);
 const sharedResponses=await Promise.all(Array.from({length:8},(_,n)=>request('/api/progress',{cookie:sharedCookies,owner:sharedOwner,body:{...part,id:`shared-runtime-${n}`}})));
 assert.equal(sharedResponses.filter(response=>response.status===200).length,7-used,'D1 browser allowance is shared across account Durable Objects');
 assert.equal((await(await request('/api/progress',{cookie:sharedCookies,owner:sharedOwner,energy:true})).json()).resources.energy,0);
 const exhausted=await request('/api/progress',{cookie:sharedCookies,owner:sharedOwner,energy:true,body:{...part,id:'energy-runtime-exhausted'}});
 assert.equal(exhausted.status,429);
 assert.equal((await exhausted.json()).status,'browser-energy-limit');
 const freeJump=await request('/api/progress',{cookie:computerCookies,owner,energy:true,body:{...freeLocation,stepId:getPartQuestionIds(freeLocation)[3],type:'question-navigation',kind:'jump',id:'runtime-free-starter-jump'}});
 assert.equal(freeJump.status,200,await freeJump.clone().text());
 assert.equal((await freeJump.json()).resources.energy,0,'starter jumps need no energy');
 const freeExplanation=await request('/api/progress',{cookie:computerCookies,owner,body:{...freeLocation,type:'explanation-unlock',stepId:'exam-p09-q1-1'}});
 assert.equal(freeExplanation.status,200,await freeExplanation.clone().text());const freeReceipt=await freeExplanation.json();assert.equal(freeReceipt.resources.gems,200);assert.ok(freeReceipt.explanation.markdown);
 const pricedExplanation=await request('/api/progress',{cookie:computerCookies,owner,body:{...location,type:'explanation-unlock',stepId:'exam-p09-q1-9'}});
 assert.equal(pricedExplanation.status,200,await pricedExplanation.clone().text());assert.equal((await pricedExplanation.json()).resources.gems,150,'later unpurchased explanations still cost gems');
 const rewardRegistration=await request('/api/auth/register',{ip:'192.0.2.4',body:{username:'reward-student',phone:'0591234568',password:'Runtime123',curriculum:'gaza',path:'scientific'}});
 assert.equal(rewardRegistration.status,201);
 const rewardOwner=`account:${(await rewardRegistration.json()).account.id}`,rewardCookies=cookies(rewardRegistration);
 let finalReward;
 for(const [n,stepId] of freeIds.slice(0,10).entries()) {
   const answer=await request('/api/progress',{cookie:rewardCookies,owner:rewardOwner,body:{...part,...freeLocation,stepId,correct:true,id:`runtime-gem-${n}`}});
   assert.equal(answer.status,200,await answer.clone().text());finalReward=await answer.json();assert.equal(finalReward.gemReward,7);
 }
 assert.equal(finalReward.resources.gems,270);
 const rewardRetry=await request('/api/progress',{cookie:rewardCookies,owner:rewardOwner,body:{...part,...freeLocation,stepId:freeIds[9],correct:true,id:'runtime-gem-9'}});
 assert.equal((await rewardRetry.json()).resources.gems,270);
 const ownerCredentials={identifier:'runtime-owner',password:'Owner123'};
 const ownerSignup=await request('/api/auth/register',{ip:'192.0.2.10',body:{
   username:ownerCredentials.identifier,phone:'0591234510',password:ownerCredentials.password,curriculum:'gaza',path:'scientific',
 }});
 assert.equal(ownerSignup.status,201,await ownerSignup.clone().text());
 const ownerAccountId=(await ownerSignup.json()).account.id;
 await db.prepare("UPDATE accounts SET staff_role='owner' WHERE id=?").bind(Number(ownerAccountId)).run();
 for(const [index,agent] of [ua.computer,ua.computer,ua.phone,ua.phone].entries()) {
   const ip=`192.0.2.${11+index}`;
   const login=await request('/api/auth/sign-in',{agent,ip,body:ownerCredentials});
   assert.equal(login.status,200,await login.clone().text());
   const cookie=cookies(login);
   const restored=await request('/api/auth/session',{agent,ip,cookie});
   assert.equal(restored.status,200,await restored.clone().text());
   assert.equal((await restored.json()).account.isOwner,true);
   assert.equal((await request('/api/progress',{agent,ip,cookie,owner:`account:${ownerAccountId}`})).status,200);
 }
 console.log('Recovered Worker passed: unlimited owner devices, shared-browser signups and energy quota, old client response compatibility, Super-only jumps, free starter lessons, unique rewards and idempotent retries.');
}finally{await mf.dispose();}
