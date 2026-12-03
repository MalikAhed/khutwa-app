import assert from 'node:assert/strict';
import test from 'node:test';
import { createLearnerSession } from '../src/services/learner-session.js';
import { createReferralAttribution } from '../src/services/referral-attribution.js';
import { superContactUrl } from '../src/ui/super-subject-picker.js';

const firstCode = 'a'.repeat(32);
const otherCode = 'b'.repeat(32);
const baseUrl = '/api/referrals';
const account = { id:'41', username:'learner41', accountType:'free', curriculum:'gaza', path:'scientific' };

function createStorage() {
  const values = new Map();
  return {
    getItem:key => values.get(key) ?? null,
    setItem:(key, value) => values.set(key, value),
    removeItem:key => values.delete(key),
  };
}

test('a referral survives reload and is claimed only after sign-in', async () => {
  const storage = createStorage();
  const requests = [];
  let signedIn = false;
  const fetchImpl = async (url, options) => {
    requests.push([url, options.body && JSON.parse(options.body)]);
    if (url === '/api/auth/session') return Response.json({ account:signedIn ? account : null });
    if (url === '/api/auth/sign-in') {
      signedIn = true;
      return Response.json({ account });
    }
    return Response.json({ status:'attributed', code:firstCode });
  };
  createReferralAttribution({ baseUrl, storage, fetchImpl }).capture(firstCode);
  const referralAttribution = createReferralAttribution({ baseUrl, storage, fetchImpl });
  referralAttribution.capture('bad-link');
  const learner = createLearnerSession({ apiBase:'/api/auth', fetchImpl, referralAttribution });

  assert.equal((await learner.restoreSession()).status, 'guest');
  assert.equal(requests.length, 1);
  assert.equal((await learner.signIn({ identifier:'learner41', password:'Example123' })).status, 'signed-in');
  await referralAttribution.synchronize(41);
  assert.deepEqual(requests.at(-1), [`${baseUrl}/claim`, { code:firstCode, accountId:41 }]);
  assert.deepEqual(learner.getSubscriptionContact('account:41'), { accountId:41, referralCode:firstCode });
  assert.equal(learner.getSubscriptionContact('account:42'), null);
});

test('a temporary failure retries for the same student and an existing attribution wins', async () => {
  const storage = createStorage();
  const requests = [];
  let available = false;
  const fetchImpl = async (url, options) => {
    const payload = options.body && JSON.parse(options.body);
    requests.push([url, payload]);
    if (payload && !available) return Response.json({ status:'unavailable' }, { status:503 });
    if (payload) return Response.json({ status:'attributed', code:otherCode });
    return Response.json({ status:'unattributed' });
  };
  const initial = createReferralAttribution({ baseUrl, storage, fetchImpl });
  initial.capture(firstCode);
  await Promise.all([initial.synchronize(41), initial.synchronize(41)]);
  assert.equal(requests.length, 1);

  const reopened = createReferralAttribution({ baseUrl, storage, fetchImpl });
  reopened.capture(otherCode);
  await reopened.synchronize(42);
  assert.deepEqual(requests.at(-1), [`${baseUrl}/claim?accountId=42`, undefined]);
  assert.equal(reopened.getCode(42), null);

  available = true;
  await reopened.synchronize(41);
  assert.deepEqual(requests.at(-1), [`${baseUrl}/claim`, { code:firstCode, accountId:41 }]);
  assert.equal(reopened.getCode(41), otherCode);
  assert.equal(reopened.getCode(42), null);
  const reloaded = createReferralAttribution({ baseUrl, storage, fetchImpl });
  await reloaded.synchronize(41);
  assert.deepEqual(requests.at(-1), [`${baseUrl}/claim?accountId=41`, undefined]);
});

test('an inactive referral is cleared only after a definitive response', async () => {
  const requests = [];
  const attribution = createReferralAttribution({
    baseUrl,
    storage:createStorage(),
    fetchImpl:async (url, { method }) => {
      requests.push(method || 'GET');
      if (method === 'POST') return Response.json({ status:'inactive' }, { status:404 });
      return Response.json({ status:'unattributed' });
    },
  });
  attribution.capture(firstCode);
  await attribution.synchronize(41);
  await attribution.synchronize(41);
  assert.deepEqual(requests, ['POST', 'GET']);
});

test('both paid plans include the student ID and confirmed referral in WhatsApp', () => {
  const contact = { accountId:41, referralCode:firstCode };
  const plans = [
    [{ priceIls:100, label:'جميع المواد' }, []],
    [{ priceIls:15, label:'مواد محددة' }, [{ name:'الرياضيات' }]],
  ];
  for (const [plan, subjects] of plans) {
    const url = new URL(superContactUrl(plan, subjects, 'ليان', contact));
    assert.equal(url.origin, 'https://wa.me');
    assert.match(url.searchParams.get('text'), new RegExp(`معرّف الحساب: 41\nرمز إحالة المعلّم: ${firstCode}$`));
  }
});
