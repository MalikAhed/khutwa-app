import assert from "node:assert/strict";
import test from "node:test";
import { ENERGY_REFILL_MS, SUPER_TRIAL_MS, nextEnergyReset, energyDay, refillResources, resourceSnapshot, spendEnergy } from "../src/domain/learner-resources.js";
import { createLearnerResources } from "../src/services/learner-resources.js";
import { questionRewardKey } from "../src/domain/question-rewards.js";

test('local gem credits persist with their receipt and never grant client credits to HTTP accounts',async()=>{
  const values=new Map(),storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
  const options={storage,getAccountType:()=> 'free',now:()=>1_000_000};
  const answer={subjectId:'ict',stepId:'exam-p09-q1-1',correct:true};
  const resources=createLearnerResources(options);
  await resources.reserveLocalAnswer('demo:gems','correct-1',answer);
  await resources.creditLocalAnswer('demo:gems','correct-1',answer);
  await resources.creditLocalAnswer('demo:gems','correct-1',answer);
  await resources.creditLocalAnswer('demo:gems','repeat-1',answer);
  assert.equal(resources.get('demo:gems').gems,207);
  assert.equal(resources.getGemReward('demo:gems','correct-1'),7);
  assert.equal(resources.getGemReward('demo:gems','repeat-1'),0);
  await resources.spend('demo:gems','later-answer');
  await resources.unlockExplanation('demo:gems',{subjectId:'biology',lessonId:'lesson',partId:'part',stepId:'question'},
    {step:{type:'mcq',content:{correctFeedback:'شرح السؤال'}}});
  const reopened=createLearnerResources(options);
  await reopened.creditLocalAnswer('demo:gems','repeat-after-reload',answer);
  assert.equal(reopened.get('demo:gems').gems,157,'purchases preserve reward receipts and cannot refund themselves on replay');
  assert.equal(reopened.get('demo:other').gems,200);
  const remote=createLearnerResources({...options,apiBase:'/api/progress'});
  await remote.reserveLocalAnswer('account:1','forged-client-credit',answer);
  await remote.creditLocalAnswer('account:1','forged-client-credit',answer);
  assert.equal(remote.get('account:1').gems,200);
});

test('local instances preserve other tabs purchases and both answer receipts',async()=>{
  const values=new Map(),storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
  const options={storage,getAccountType:()=> 'free',now:()=>1_000_000};
  const owner='demo:two-tabs',first=createLearnerResources(options),second=createLearnerResources(options);
  first.get(owner);second.get(owner);
  const answerA={subjectId:'ict',stepId:'exam-p09-q1-1',correct:true},answerB={subjectId:'ict',stepId:'exam-p57-q1-b2',correct:true};
  const purchase={subjectId:'biology',lessonId:'lesson',partId:'part',stepId:'question'};
  await first.reserveLocalAnswer(owner,'answer-a',answerA);await first.creditLocalAnswer(owner,'answer-a',answerA);
  await second.reserveLocalAnswer(owner,'answer-b',answerB);
  await Promise.all([
    first.unlockExplanation(owner,purchase,{step:{type:'mcq',content:{correctFeedback:'شرح السؤال'}}}),
    second.creditLocalAnswer(owner,'answer-b',answerB),
  ]);
  await first.spend(owner,'later-answer');
  const restored=createLearnerResources(options);
  assert.equal(restored.get(owner).gems,164);assert.equal(restored.hasExplanation(owner,purchase),true);
  const saved=JSON.parse(values.get('tawjihi:resources:v1:demo%3Atwo-tabs'));
  assert.equal(saved.localGemRewards.length,2);assert.equal(saved.localGemPending,undefined);
  await restored.creditLocalAnswer(owner,'repeated',answerA);assert.equal(restored.get(owner).gems,164);
});

test('pending local receipts survive denied reads and canonical aliases share one reward',async()=>{
  const values=new Map();let denyRead=false;
  const storage={getItem:key=>{if(denyRead)throw Error('Read interrupted');return values.get(key);},setItem:(key,value)=>values.set(key,value)};
  const resources=createLearnerResources({storage,getAccountType:()=> 'free'}),owner='demo:pending-alias';
  const old={subjectId:'arabic',stepId:'arabic-p157-mcq04-occurrence2',correct:true},canonical={...old,stepId:'arabic-p157-mcq04'};
  await resources.reserveLocalAnswer(owner,'original',old);
  const before=new Map(values);denyRead=true;
  await assert.rejects(resources.creditLocalAnswer(owner,'original',canonical),/Read interrupted/);
  assert.deepEqual(values,before,'a failed read cannot replace the retained reservation');
  denyRead=false;await resources.creditLocalAnswer(owner,'original',canonical);
  await resources.reserveLocalAnswer(owner,'repeat',old);await resources.creditLocalAnswer(owner,'repeat',old);
  assert.equal(resources.get(owner).gems,207);assert.equal(resources.getGemReward(owner,'repeat'),0);
});

test('a queued local explanation purchase rechecks cancellation after acquiring its lock',async context=>{
  if(!globalThis.navigator?.locks?.request){context.skip('Web Locks are unavailable in this test runtime');return;}
  const values=new Map(),storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
  const owner='demo:cancelled-purchase',resources=createLearnerResources({storage,getAccountType:()=> 'free'});
  let release,entered;
  const ready=new Promise(resolve=>{entered=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  const held=navigator.locks.request('tawjihi:resources:v1:demo%3Acancelled-purchase',async()=>{entered();await gate;});
  await ready;
  const controller=new AbortController();
  const purchasing=resources.unlockExplanation(owner,{subjectId:'biology',lessonId:'lesson',partId:'part',stepId:'question'},
    {signal:controller.signal,step:{type:'mcq',content:{correctFeedback:'شرح السؤال'}}});
  const rejected=assert.rejects(purchasing,{name:'AbortError'});
  controller.abort();release();await held;await rejected;
  assert.equal(resources.get(owner).gems,200);assert.equal(values.size,0);
});

test('versioned gem rewards can increase the balance and stale receipts cannot undo rewards or refund purchases',()=>{
  const resources=createLearnerResources({getAccountType:()=>"free",apiBase:'/api/progress',now:()=>1_000_000});
  resources.confirm('account:1',{energy:7,gems:100,refillAt:1_000_000,gemRevision:0});
  resources.confirm('account:1',{energy:0,gems:350,refillAt:1_000_000,gemRevision:1});
  assert.equal(resources.get('account:1').gems,350);
  resources.confirm('account:1',{energy:0,gems:300,refillAt:1_000_000,gemRevision:2});
  resources.confirm('account:1',{energy:0,gems:300,refillAt:1_000_000,gemRevision:2,correctTowardGems:3});
  resources.confirm('account:1',{energy:0,gems:350,refillAt:1_000_000,gemRevision:1});
  resources.confirm('account:1',{energy:6,gems:100,refillAt:1_000_000,gemRevision:0});
  assert.equal(resources.get('account:1').gems,300);
  assert.equal(resources.get('account:1').correctTowardGems,3);
});

test("a purchase on a removed duplicate remains unlocked without another charge", async () => {
  const owner = "demo:retired-question";
  const canonical = { subjectId:"arabic", stepId:"arabic-p157-mcq04" };
  const saved = { energy:7, gems:150, refillAt:1_000_000,
    explanationUnlocks:[JSON.stringify(["arabic", "arabic-p157-mcq04-occurrence2"])] };
  const storage = { getItem:() => JSON.stringify(saved), setItem:assert.fail };
  const resources = createLearnerResources({ storage, now:() => 1_000_000, getAccountType:() => "free" });
  assert.equal(resources.hasExplanation(owner, canonical), true);
  const explanation = await resources.unlockExplanation(owner, canonical,
    { step:{ type:"mcq", content:{ correctFeedback:"Retained explanation" } } });
  assert.equal(explanation.markdown, "Retained explanation");
  assert.equal(resources.get(owner).gems, 150);
  assert.deepEqual(resources.get(owner).explanationUnlocks, [questionRewardKey(canonical)]);
  assert.equal(saved.explanationUnlocks[0], JSON.stringify(["arabic", "arabic-p157-mcq04-occurrence2"]));
});

test("fixture purchases follow both cross-part ICT aliases without rewriting stored receipts", async () => {
  const moves = [
    ["smartphone-operating-systems","ios-files","exam-p09-q1-7","android-features","ict-unit2-p069-mobile-q46"],
    ["my-mobile-app","calculator-events","classified-u2-p72-mcq-3","app-inventor-blocks","ict-unit2-p072-app-mcq-q03"],
  ];
  const saved = { energy:7, gems:100, refillAt:1_000_000,
    explanationUnlocks:moves.map(([, , oldId])=>JSON.stringify(["ict",oldId])) };
  const original = structuredClone(saved);
  const resources = createLearnerResources({storage:{getItem:()=>JSON.stringify(saved),setItem:assert.fail},now:()=>1_000_000,getAccountType:()=>"free"});
  for (const [lessonId,from,oldId,to,stepId] of moves) {
    const old = {subjectId:"ict",lessonId,partId:from,stepId:oldId};
    const canonical = {...old,partId:to,stepId};
    assert.equal(resources.hasExplanation("demo:moved",old),true);
    assert.equal(resources.hasExplanation("demo:moved",canonical),true);
    assert.equal((await resources.unlockExplanation("demo:moved",canonical,
      {step:{type:"mcq",content:{correctFeedback:"Retained explanation"}}})).markdown,"Retained explanation");
  }
  assert.equal(resources.get("demo:moved").gems,100);
  assert.deepEqual(saved,original);
});

test("all seven units of energy reset together at Palestine midnight, including DST boundaries", () => {
  for (const start of [Date.parse('2026-11-05T12:00:00Z'), Date.parse('2026-03-27T12:00:00Z'), Date.parse('2026-10-23T12:00:00Z')]) {
    let balance = refillResources(null, start);
    for (let i=0;i<7;i++) balance=spendEnergy(balance,start);
    const midnight=nextEnergyReset(start);
    assert.equal(energyDay(midnight-1),energyDay(start));
    assert.notEqual(energyDay(midnight),energyDay(start));
    assert.equal(refillResources(balance,midnight-1).energy,0);
    assert.equal(refillResources(balance,midnight).energy,7);
    assert.equal(refillResources(balance,start-86400000).energy,0,'clock rollback never refills');
    assert.equal(refillResources(balance,midnight+86400000,{allowRefill:false}).energy,0,'offline clients cannot grant another day');
    assert.equal(resourceSnapshot(balance,false,start).nextEnergyAt,midnight);
  }
});

test("fixture balances survive reopening, stay isolated and regenerate while closed", async () => {
  const values = new Map();
  const storage = { getItem:key => values.get(key), setItem:(key,value) => values.set(key,value) };
  let time = 1_000_000;
  let type = "free";
  const create = () => createLearnerResources({ storage, now:() => time, getAccountType:() => type });
  const resources = create();
  await resources.spend("demo:a", "answer-1");
  assert.equal(create().get("demo:a").energy, 6);
  assert.equal(resources.get("demo:b").energy, 7);
  time += ENERGY_REFILL_MS;
  assert.equal(create().get("demo:a").energy, 7);
  type = "subscribed";
  for (let i = 0; i < 20; i++) await resources.spend("demo:a", `pro-${i}`);
  assert.equal(resources.get("demo:a").unlimited, true);
  type = "free";
  assert.equal(resources.get("demo:a").energy, 7);
});

test("cached and current tabs share one local balance without losing gems or unlocks", async () => {
  const owner="demo:existing", key="tawjihi:resources:v1:demo%3Aexisting", now=1_000_000;
  const original={hearts:3,gems:443,refillAt:now,explanationUnlocks:['["ict","exam-p09-q1-1"]']};
  const values=new Map([[key,JSON.stringify(original)]]);
  const storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
  const create=()=>createLearnerResources({storage,now:()=>now,getAccountType:()=>"free"});
  const current=create();
  assert.equal(current.get(owner).energy,3);

  storage.setItem(key,JSON.stringify({...original,hearts:2}));
  await current.spend(owner,"current-answer");
  const saved=JSON.parse(storage.getItem(key));
  assert.equal(saved.hearts,1);
  assert.equal(saved.energy,undefined,"the shared storage has a single balance field");
  assert.equal(saved.gems,443);
  assert.deepEqual(saved.explanationUnlocks,original.explanationUnlocks);
  assert.equal(create().get(owner).energy,1);
});

test("answer access requests negotiate energy and also accept the previous server field", async () => {
  const now=Date.parse("2026-11-05T12:00:00Z");
  for (const balanceField of ["energy","hearts"]) {
    let requests=0;
    const resources=createLearnerResources({getAccountType:()=>"free",now:()=>now,apiBase:"/api/progress",
      fetchImpl:async (url,{headers})=>{
        requests++;
        assert.equal(url,"/api/progress");
        assert.equal(new Headers(headers).get("x-khutwa-energy"),"1");
        return Response.json({accountId:"1",resources:{[balanceField]:0,gems:193,refillAt:now}});
      }});
    assert.match(await resources.checkAnswerAccess("account:1"),/نفدت/);
    assert.equal(requests,1);
    assert.equal(resources.get("account:1").energy,0);
    assert.equal(resources.get("account:1").nextEnergyAt,nextEnergyReset(now));
    assert.equal(resources.get("account:1").gems,193);
  }
});

test("server receipts acknowledge once and preserve other pending energy reservations", async () => {
  const resources = createLearnerResources({ now:() => 1_000_000, getAccountType:() => "free" });
  await resources.spend("account:1", "answer-1");
  await resources.spend("account:1", "answer-2");
  resources.confirm("account:1", { energy:7, gems:200, refillAt:1_000_000 });
  assert.equal(resources.get("account:1").energy, 5);
  resources.confirm("account:1", { energy:6, gems:200, refillAt:1_000_000 }, "answer-1");
  assert.equal(resources.get("account:1").energy, 5);
  resources.confirm("account:1", { energy:5, gems:200, refillAt:1_000_000 }, "answer-2");
  resources.confirm("account:1", { energy:5, gems:200, refillAt:1_000_000 }, "answer-2");
  assert.equal(resources.get("account:1").energy, 5);
});

test("retired trials never grant unlimited energy, including saved active trials", async () => {
  const time=Date.parse('2026-11-05T12:00:00Z');
  const saved={energy:0,gems:200,refillAt:time,trialEndsAt:time+SUPER_TRIAL_MS};
  const resources=createLearnerResources({storage:{getItem:()=>JSON.stringify(saved)},getAccountType:()=>"free",now:()=>time});
  assert.equal(resources.get("account:1").unlimited,false);
  assert.equal(resources.get("account:1").trialEligible,false);
  assert.equal(resources.get("account:1").trialEndsAt,saved.trialEndsAt,'historical data is retained');
  await assert.rejects(resources.startTrial("account:1"),/no longer available/);
});

test("HTTP balances never refill from device time or reopening and new answers need internet", async () => {
  let time=Date.parse('2026-11-05T12:00:00Z'), online=true;
  const values=new Map();
  const storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
  const create=()=>createLearnerResources({storage,getAccountType:()=>"free",now:()=>time,apiBase:"/api/progress",
    fetchImpl:async()=>{if(!online)throw new Error('Offline');return {ok:true,json:async()=>({accountId:'1',resources:{energy:0,gems:200,refillAt:Date.parse('2026-11-05T12:00:00Z')}})};}});
  const resources=create();
  resources.confirm('account:1',{energy:0,gems:200,refillAt:time});
  time+=10*86400000;
  assert.equal(create().get('account:1').energy,0);
  time-=20*86400000;
  assert.equal(create().get('account:1').energy,0);
  assert.match(await resources.checkAnswerAccess('account:1'),/نفدت/);
  online=false;
  assert.match(await resources.checkAnswerAccess('account:1'),/اتصل بالإنترنت/);
});

test('a reachable API rejection is not reported as an internet outage and never permits an answer',async()=>{
  for(const response of [
    Response.json({error:'Sign in first.'},{status:401}),
    Response.json({error:'Unsupported policy.'},{status:422}),
    Response.json({accountId:'different',resources:{energy:7}}),
    new Response('<html>Upstream error</html>',{status:502}),
  ]) {
    const resources=createLearnerResources({getAccountType:()=> 'free',apiBase:'/api/progress',fetchImpl:async()=>response});
    const blocked=await resources.checkAnswerAccess('account:1');
    assert.equal(typeof blocked,'string');
    assert.doesNotMatch(blocked,/اتصل بالإنترنت/);
  }
  const resources=createLearnerResources({getAccountType:()=> 'free',apiBase:'/api/progress',fetchImpl:async()=>Response.json({error:'Invalid progress update.'},{status:422})});
  await resources.navigate('account:1',{subjectId:'ict',lessonId:'database-management',partId:'access-basics',stepId:'exam-p09-q1-1'},{kind:'continue'});
});

test('normal continuation stays free and jumping requires Super without touching retired counters',async()=>{
  const saved={energy:0,gems:0,refillAt:Date.now(),navigationRemaining:0,navigationRefillAt:Date.now(),navigationCursors:{'ict:database-management':'old-question'}};
  for(const accountType of ['free','subscribed']) {
    const resources=createLearnerResources({storage:{getItem:()=>JSON.stringify(saved),setItem:assert.fail},getAccountType:()=>accountType,apiBase:'/api/progress',fetchImpl:assert.fail});
    for(let n=0;n<20;n++)await resources.navigate('account:1',{subjectId:'ict',lessonId:'database-management',partId:'access-basics',stepId:`question-${n}`},{kind:'continue'});
    if(accountType === 'free') await assert.rejects(resources.navigate('account:1',{}),{code:'super-required'});
    else await resources.navigate('account:1',{});
    await resources.navigate('account:1',{}, {kind:'jump',solved:true});
    assert.equal(resources.getNavigationCursor('account:1',{subjectId:'ict',lessonId:'database-management'}),undefined);
    assert.equal(resources.get('account:1').navigationUnlimited,accountType==='subscribed');
    assert.equal(resources.get('account:1').energy,0);
    assert.equal(resources.get('account:1').unlimited,accountType==='subscribed','free energy and explanations stay limited');
  }
});

test("explanation receipts update balances without letting older progress receipts refund purchases", async () => {
  const key = {subjectId:"ict",lessonId:"database-management",partId:"access-basics",stepId:"exam-p09-q1-1"};
  const unlock = JSON.stringify([key.subjectId,key.stepId]);
  const time = 1_000_000;
  const receipt = {energy:7,gems:150,refillAt:time,explanationUnlocks:[unlock]};
  const resources = createLearnerResources({getAccountType:() => "free",now:() => time,apiBase:"/api/progress",
    fetchImpl:async () => ({ok:true,json:async () => ({accountId:"1",resources:receipt,explanation:{markdown:"شرح السؤال"}})})});
  assert.equal((await resources.unlockExplanation("account:1",key)).markdown,"شرح السؤال");
  assert.equal(resources.hasExplanation("account:1",key),true);
  resources.confirm("account:1",{energy:6,gems:200,refillAt:time,explanationUnlocks:[]});
  assert.equal(resources.get("account:1").gems,150);
  assert.equal(resources.get("account:1").energy,6);
  assert.equal(resources.hasExplanation("account:1",key),true);
  assert.equal(resources.hasExplanation("account:2",key),false);
});

test("new HTTP purchases show the current lesson explanation after server confirmation", async () => {
  const key = {subjectId:"biology",lessonId:"lesson",partId:"part",stepId:"question"};
  for (const type of ["mcq", "exam-question"]) {
    const step = {type, content:type === "mcq" ? {correctFeedback:"Reviewed explanation"} : {solution:"Reviewed explanation"}};
    let requests = 0;
    const resources = createLearnerResources({getAccountType:() => "free",now:() => 1_000_000,apiBase:"/api/progress",
      fetchImpl:async () => {
        requests++;
        return {ok:true,json:async () => ({accountId:"1",
          resources:{energy:7,gems:150,refillAt:1_000_000,explanationUnlocks:[questionRewardKey(key)]},
          explanation:{markdown:"Older account-service explanation"}})};
      }});
    assert.equal((await resources.unlockExplanation("account:1",key,{step})).markdown,"Reviewed explanation");
    assert.equal(requests,1,"a new purchase still requires server confirmation");
    assert.equal(resources.get("account:1").gems,150);
    assert.equal(resources.hasExplanation("account:1",key),true);
    assert.equal((await resources.unlockExplanation("account:1",key,{step})).markdown,"Reviewed explanation");
    assert.equal(requests,1,"reopening uses the confirmed entitlement without another purchase");
  }
});

test("current authored text cannot bypass a rejected or wrong-account purchase", async () => {
  const key = {subjectId:"biology",lessonId:"lesson",partId:"part",stepId:"question"};
  const step = {type:"mcq",content:{correctFeedback:"Reviewed explanation"}};
  for (const status of [402,200]) {
    const resources = createLearnerResources({getAccountType:() => "free",now:() => 1_000_000,apiBase:"/api/progress",
      fetchImpl:async () => ({ok:status === 200,status,json:async () => ({accountId:status === 200 ? "2" : "1",
        resources:{energy:7,gems:0,refillAt:1_000_000,explanationUnlocks:[]},
        explanation:{markdown:"Older account-service explanation"}})})});
    await assert.rejects(resources.unlockExplanation("account:1",key,{step}),
      status === 402 ? {code:"insufficient-gems"} : /active account changed/);
    assert.equal(resources.hasExplanation("account:1",key),false);
    assert.equal(resources.get("account:1").gems,status === 402 ? 0 : 200);
  }
});

test("fixture explanation purchases persist atomically and reopen without another charge", async () => {
  const values = new Map();
  const storage = {getItem:key => values.get(key),setItem:(key,value) => values.set(key,value)};
  const key = {subjectId:"biology",lessonId:"lesson",partId:"part",stepId:"question"};
  const step = {type:"mcq",content:{correctFeedback:"نشرح السبب المعتمد في السؤال."}};
  const create = () => createLearnerResources({storage,getAccountType:() => "free"});
  const resources = create();
  await Promise.all([resources.unlockExplanation("demo:a",key,{step}),resources.unlockExplanation("demo:a",key,{step})]);
  assert.equal(resources.get("demo:a").gems,150);
  const reopened = create();
  assert.equal(reopened.hasExplanation("demo:a",key),true);
  await reopened.unlockExplanation("demo:a",key,{step});
  assert.equal(reopened.get("demo:a").gems,150);
  assert.equal(reopened.get("demo:b").gems,200);
  const broken = createLearnerResources({getAccountType:() => "free",storage:{getItem:() => null,setItem:() => {throw new Error("Full storage");}}});
  await assert.rejects(broken.unlockExplanation("demo:a",key,{step}),/Full storage/);
  assert.equal(broken.get("demo:a").gems,200);
  assert.equal(broken.hasExplanation("demo:a",key),false);
});


test("downloaded paid-lesson explanations open offline for confirmed purchases and active Super only", async () => {
  const values = new Map();
  const storage = {getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
  const key = {subjectId:"ict",lessonId:"smartphone-operating-systems",partId:"android-features",stepId:"exam-p09-q1-9"};
  const step = {type:"mcq",content:{correctFeedback:"شرح محفوظ مع الدرس"}};
  let time=1_000_000, requests=0, type="free";
  const create=()=>createLearnerResources({storage,now:()=>time,getAccountType:()=>type,apiBase:"/api/progress",
    fetchImpl:async()=>{requests++;throw new TypeError("Offline");}});
  const resources=create();
  resources.confirm("account:purchased",{energy:7,gems:150,refillAt:time,explanationUnlocks:[questionRewardKey(key)]});
  resources.confirm("account:trial",{energy:7,gems:200,refillAt:time,trialEndsAt:time+SUPER_TRIAL_MS});
  const saved=new Map(values);
  const reopened=create();
  assert.equal((await reopened.unlockExplanation("account:purchased",key,{step})).markdown,step.content.correctFeedback);
  await assert.rejects(reopened.unlockExplanation("account:trial",key,{step}),{code:"connection-required"});
  type="subscribed";
  assert.equal((await reopened.unlockExplanation("account:subscribed",key,{step})).markdown,step.content.correctFeedback);
  type="free";
  assert.equal(requests,1,"retired trials cannot grant offline explanations; purchased and subscribed explanations stay offline");
  assert.deepEqual(values,saved,"offline reading neither spends gems nor creates permanent purchases");
  assert.equal(reopened.hasExplanation("account:trial",key),false);
  await assert.rejects(reopened.unlockExplanation("account:other",key,{step}),{code:"connection-required"});
  time+=SUPER_TRIAL_MS;
  await assert.rejects(reopened.unlockExplanation("account:trial",key,{step}),{code:"connection-required"});
  assert.equal(reopened.get("account:trial").gems,200);
  assert.equal((await reopened.unlockExplanation("account:purchased",key,{step})).markdown,step.content.correctFeedback);
  const aborted=new AbortController();aborted.abort();
  await assert.rejects(reopened.unlockExplanation("account:purchased",key,{step,signal:aborted.signal}),{name:"AbortError"});
});


test('lowering a legacy balance preserves gems, purchased solutions and reward versions',()=>{
  const saved={hearts:10,gems:631,refillAt:1_000_000,gemRevision:12,explanationUnlocks:['["ict","exam-p09-q1-1"]']};
  const balance=refillResources(saved,1_000_000);
  assert.equal(balance.energy,7); assert.equal(balance.gems,631); assert.equal(balance.gemRevision,12);
  assert.deepEqual(balance.explanationUnlocks,saved.explanationUnlocks);
});

test('starter lesson jumps are free even with no energy, including persisted Math 2 identities',async()=>{
  const resources=createLearnerResources({getAccountType:()=> 'free',apiBase:'/api/progress',fetchImpl:assert.fail});
  resources.confirm('account:1',{energy:0,gems:0,refillAt:Date.now(),gemRevision:0});
  for(const key of [{subjectId:'ict',lessonId:'database-management'},{subjectId:'mathematics',lessonId:'average-change'},{subjectId:'mathematics',lessonId:'indefinite-integral'},{subjectId:'mathematics',lessonId:'indefinite-integral-rules'}])
    await resources.navigate('account:1',key,{kind:'jump',solved:false});
});


test('starter explanations are included for free and partial subscribers without gems or purchase requests',async()=>{
 for(const accountType of ['free','subscribed']) {
  let requests=0;
  const resources=createLearnerResources({getAccountType:()=>accountType,hasSuperAccess:()=>false,apiBase:'/api/progress',fetchImpl:async()=>{requests++;throw Error('offline');}});
  const key={subjectId:'ict',lessonId:'database-management',partId:'access-basics',stepId:'exam-p09-q1-1'};
  resources.confirm('account:starter',{energy:0,gems:0,refillAt:Date.now()});
  const explanation=await resources.unlockExplanation('account:starter',key,{step:{type:'mcq',content:{correctFeedback:'Free full-trial solution'}}});
  assert.equal(explanation.markdown,'Free full-trial solution');assert.equal(requests,0);
  assert.equal(resources.get('account:starter').gems,0);assert.equal(resources.hasExplanation('account:starter',key),false);
 }
});
