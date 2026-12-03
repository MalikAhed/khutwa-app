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

const teacherName = 'المعلّم أحمد';
const accountSuccess = { status:'attributed', code:firstCode, teacherName };

function mockReferralApi({ invitation, confirm, read } = {}) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    const route = new URL(url, 'https://khutwa.test');
    const body = options.body && JSON.parse(options.body);
    const code = route.searchParams.get('code');
    requests.push({ route:route.pathname, method:options.method || 'GET', code, body });
    if (route.pathname.endsWith('/invitation')) {
      return invitation?.(code) ?? Response.json({ teacherName });
    }
    if (route.pathname.endsWith('/confirm')) {
      return confirm?.(body) ?? Response.json(accountSuccess);
    }
    return read?.(route.searchParams.get('accountId')) ?? Response.json({ status:'unattributed' });
  };
  return { requests, fetchImpl };
}

test('sign-in never confirms a durable invite and names are preserved for explicit confirmation', async () => {
  const storage = createStorage();
  const api = mockReferralApi();
  let signedIn = false;
  const fetchImpl = async (url, options) => {
    if (url === '/api/auth/session') return Response.json({ account:signedIn ? account : null });
    if (url === '/api/auth/sign-in') {
      assert.equal(JSON.parse(options.body).referralCode, undefined);
      signedIn = true;
      return Response.json({ account });
    }
    return api.fetchImpl(url, options);
  };
  await createReferralAttribution({ baseUrl, storage, fetchImpl }).capture(firstCode);
  const referralAttribution = createReferralAttribution({ baseUrl, storage, fetchImpl });
  const learner = createLearnerSession({ apiBase:'/api/auth', fetchImpl, referralAttribution });

  assert.equal((await learner.restoreSession()).status, 'guest');
  assert.equal((await learner.signIn({ identifier:'learner41', password:'Example123' })).status, 'signed-in');
  await referralAttribution.synchronize(41);
  assert.equal(learner.getReferralAccountId(), 41);
  assert.equal(learner.getLearnerDisplayName(), 'learner41');
  assert.equal(learner.getSubscriptionContact('account:41').referralCode, null);
  assert.equal(api.requests.some(({ method }) => method === 'POST'), false);
  const { pending } = referralAttribution.getInvitation(41);
  assert.equal(pending.teacherName, teacherName);
  await referralAttribution.confirm(41, pending.id, () => true);
  assert.deepEqual(api.requests.at(-1).body, { code:firstCode, accountId:41 });
  assert.deepEqual(learner.getSubscriptionContact('account:41'), { accountId:41, referralCode:firstCode });
  assert.equal(learner.getSubscriptionContact('account:42'), null);
});

test('the URL can be cleaned once the candidate is durable, before the validation response', async () => {
  const storage = createStorage();
  let staged = false;
  let recovered = false;
  const { fetchImpl } = mockReferralApi({
    invitation() {
      assert.equal(staged, true);
      return Response.json({ teacherName });
    },
  });
  await createReferralAttribution({ baseUrl, storage, fetchImpl }).capture(firstCode, () => {
    const reopened = createReferralAttribution({ baseUrl, storage, fetchImpl });
    recovered = reopened.getInvitation(null).candidate.code === firstCode;
    staged = true;
  });
  assert.equal(recovered, true);
  const memoryOnly = createReferralAttribution({
    baseUrl, fetchImpl, storage:{ ...storage, setItem:() => { throw new Error('blocked'); } },
  });
  let mayDiscardUrl = false;
  await memoryOnly.capture(firstCode, () => { mayDiscardUrl = true; });
  assert.equal(mayDiscardUrl, false);
  assert.equal(memoryOnly.getInvitation(null).pending.code, firstCode);
});

test('signup carries the validated invitation and awaits explicit linking', async () => {
  const api = mockReferralApi();
  const fetchImpl = async (url, options) => {
    if (url === '/api/auth/register') {
      assert.equal(JSON.parse(options.body).referralCode, firstCode);
      return Response.json({ account });
    }
    return api.fetchImpl(url, options);
  };
  const referralAttribution = createReferralAttribution({ baseUrl, storage:createStorage(), fetchImpl });
  await referralAttribution.capture(firstCode);
  const learner = createLearnerSession({ apiBase:'/api/auth', fetchImpl, referralAttribution });
  const result = await learner.createAccount({ username:'learner41', phone:'0591234567', password:'Example123', curriculum:'gaza', path:'scientific' });

  assert.equal(result.status, 'created');
  assert.equal(referralAttribution.getInvitation(41).pending.code, firstCode);
  assert.equal(api.requests.some(({ method }) => method === 'POST'), false);
});

test('malformed, inactive, and offline replacements leave a validated invite until its deadline', async () => {
  const storage = createStorage();
  let time = 100;
  let available = true;
  const { fetchImpl } = mockReferralApi({
    invitation(code) {
      if (code === firstCode) return Response.json({ teacherName });
      return Response.json({ status:'unavailable' }, { status:available ? 404 : 503 });
    },
  });
  const options = { baseUrl, storage, fetchImpl, now:() => time };
  const initial = createReferralAttribution(options);
  await initial.capture(firstCode);
  await initial.capture('malformed');
  await initial.capture(otherCode);
  assert.equal(initial.getInvitation(null).pending.code, firstCode);
  available = false;
  await initial.capture(otherCode);
  const reopened = createReferralAttribution(options);
  await reopened.validate();
  assert.equal(reopened.getInvitation(null).pending.code, firstCode);
  time += 24 * 60 * 60 * 1000;
  assert.equal(reopened.getInvitation(null).pending, null);
  assert.equal(await reopened.getRegistrationCode(), null);
});

test('a confirmed request survives failures and account switches, and reconciles to the first attribution', async () => {
  const storage = createStorage();
  let available = false;
  const { fetchImpl, requests } = mockReferralApi({
    confirm() {
      return available ? Response.json({ ...accountSuccess, code:otherCode })
        : Response.json({ status:'unavailable' }, { status:503 });
    },
  });
  const first = createReferralAttribution({ baseUrl, storage, fetchImpl });
  await first.capture(firstCode);
  const { pending } = first.getInvitation(41);
  await Promise.all([
    first.confirm(41, pending.id, () => true),
    first.confirm(41, pending.id, () => true),
  ]);
  assert.equal(requests.filter(({ method }) => method === 'POST').length, 1);
  assert.equal(first.getInvitation(41).outcome, 'retry');

  const reopened = createReferralAttribution({ baseUrl, storage, fetchImpl });
  assert.equal(reopened.getInvitation(42).pending, null);
  assert.equal(reopened.getInvitation(42).confirmed, null);
  await reopened.synchronize(42);
  assert.equal(requests.at(-1).method, 'GET');
  available = true;
  await reopened.synchronize(41);
  assert.deepEqual(requests.at(-1).body, { code:firstCode, accountId:41 });
  assert.equal(reopened.getInvitation(41).confirmed, null);
  assert.equal(reopened.getInvitation(41).outcome, 'existing');
  assert.equal(reopened.getCode(41), otherCode);
  assert.equal(reopened.getCode(42), null);
});

test('old tabs cannot skip a replacement or retry a confirmation after another tab acknowledges it', async () => {
  const storage = createStorage();
  let reply;
  const response = new Promise(resolve => { reply = resolve; });
  const { fetchImpl, requests } = mockReferralApi({ confirm:() => response });
  const lockQueues = new Map();
  const locks = {
    request(name, callback) {
      const work = (lockQueues.get(name) ?? Promise.resolve()).then(callback);
      lockQueues.set(name, work);
      return work;
    },
  };
  const first = createReferralAttribution({ baseUrl, storage, fetchImpl, locks });
  const second = createReferralAttribution({ baseUrl, storage, fetchImpl, locks });
  await first.capture(firstCode);
  const old = first.getInvitation(41).pending;
  await second.capture(otherCode);
  const current = second.getInvitation(41).pending;
  await first.skip(old.id);
  await first.confirm(41, old.id, () => true);
  assert.equal(first.getInvitation(41).pending.id, current.id);
  const confirming = second.confirm(41, current.id, () => true);
  while (!requests.some(({ method }) => method === 'POST')) await new Promise(resolve => setImmediate(resolve));
  const refresher = first.synchronize(41);
  await first.confirm(42, current.id, () => true);
  reply(Response.json({ ...accountSuccess, code:otherCode }));
  await Promise.all([confirming, refresher]);
  assert.equal(requests.filter(({ method }) => method === 'POST').length, 1);
  assert.equal(first.getInvitation(42).confirmed, null);
});

test('declining an invite or switching before consent creates no request', async () => {
  const { fetchImpl, requests } = mockReferralApi();
  const service = createReferralAttribution({ baseUrl, storage:createStorage(), fetchImpl });
  await service.capture(firstCode);
  const { pending } = service.getInvitation(41);
  await service.confirm(41, pending.id, () => false);
  await service.skip(pending.id);
  assert.equal(service.getInvitation(41).pending, null);
  assert.equal(requests.some(({ method }) => method === 'POST'), false);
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
