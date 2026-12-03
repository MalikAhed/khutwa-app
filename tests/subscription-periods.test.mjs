import assert from 'node:assert/strict';
import test from 'node:test';
import { grantScope } from '../src/server/student-subscription-grants.mjs';
import { readSubscriptionSubjects } from '../src/domain/subscription-access.js';
import { publicPeriodFields } from '../src/domain/subscription-periods.js';
import { createOfflineAccess } from '../src/services/offline-access.js';
import { createLearnerSession } from '../src/services/learner-session.js';

const day = date => date + 'T00:00:00.000Z';
const now = day('2028-01-17');
const account = (subjects,end) => ({account_type:'subscribed',subscription_subjects:subjects,subscription_expires_at:end});
const buy = (prior,subjects,duration='month',time=now) => grantScope(prior,{subjects,duration,payment:'paid'},time,subjects && JSON.stringify(subjects));

test('early renewals extend selected subjects, including a legacy bundle and a previous permanent subject',()=>{
  const bundleEnd = day('2028-01-31');
  const renewed = buy(account(null,bundleEnd),['ict']);
  assert.equal(renewed.expiry,day('2028-02-29'));
  assert.deepEqual(readSubscriptionSubjects(renewed.mergedScope,Date.parse(now)),null);
  assert.deepEqual(readSubscriptionSubjects(renewed.mergedScope,Date.parse(bundleEnd)),['ict']);
  const whole = buy(account(renewed.mergedScope,renewed.expiry),null);
  assert.deepEqual(JSON.parse(whole.mergedScope).periods,{'*':day('2028-02-29'),ict:day('2028-03-29')});
  const forever = buy(account('["physics"]',null),['ict']);
  assert.deepEqual(JSON.parse(forever.mergedScope).periods,{physics:null,ict:day('2028-02-17')});
  const expired = buy(account('["ict"]',day('2027-12-15')),['ict']);
  assert.equal(expired.expiry,day('2028-02-17'));
});

test('current and cached clients receive an expiry for their respective scope',async()=>{
  const expires = day('2028-01-18');
  const purchase = buy(account('["physics"]',expires),['ict']);
  const periodFields = publicPeriodFields(purchase.mergedScope,[],Date.parse(now));
  assert.equal(periodFields.subscriptionExpiresAt,expires);
  assert.equal(periodFields.subscriptionFinalExpiresAt,day('2028-02-17'));
  let clock = Date.parse(now);
  const values = new Map();
  const storage = {getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)};
  const lease = createOfflineAccess({storage,wallNow:()=>clock,monotonicNow:()=>clock});
  lease.verify({id:'8',username:'local',curriculum:'gaza',path:'scientific',accountType:'subscribed',...periodFields},clock);
  const session = createLearnerSession({apiBase:'/api/auth',offlineAccess:lease,onError:()=>{},fetchImpl:async()=>{throw Error('offline');}});
  await session.restoreSession();
  assert.equal(session.hasSuperAccess('physics'),true);
  clock = Date.parse(expires);
  assert.equal(session.hasSuperAccess('physics'),false);
  assert.equal(session.hasSuperAccess('ict'),true);
  assert.equal(session.getAccessState({subjectId:'physics',lessonId:'electric-current-resistance'}).allowed,false);
  assert.equal(session.getAccessState({subjectId:'ict',lessonId:'smartphone-operating-systems'}).allowed,true);
});
