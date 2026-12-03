import { referralError, referralId } from './teacher-referral-store.mjs';

export const REFERRAL_CLAIM_PATH = '/api/referrals/claim';
const REFERRAL_INVITATION_PATH = '/api/referrals/invitation';
const REFERRAL_CONFIRM_PATH = '/api/referrals/confirm';
const TEACHERS_PATH = '/api/owner/teachers';
const TEACHER_ROUTE = /^\/api\/owner\/teachers\/([1-9]\d*)(?:\/(sales|payouts))?$/;
export const STUDENT_DETAIL_ROUTE = /^\/api\/owner\/students\/([1-9]\d*)$/;
const SUBSCRIPTION_ROUTE = /^\/api\/owner\/students\/([1-9]\d*)\/subscription$/;

const PAYMENT_PATH = '/api/payment-requests';
const INBOX_PATH = '/api/owner/payment-requests';
const AGENT_KEYS_PATH = '/api/owner/payment-agent-keys';
const AGENT_KEY_ROUTE = /^\/api\/owner\/payment-agent-keys\/([a-f0-9-]{36})$/;
const RECEIPT_ROUTE = /^\/api\/owner\/payment-requests\/([a-f0-9-]{36}|KW-\d{6,16})(\/verify)?$/;
export const isPaymentPath = pathname => pathname === PAYMENT_PATH || pathname === INBOX_PATH || RECEIPT_ROUTE.test(pathname) || pathname === AGENT_KEYS_PATH || AGENT_KEY_ROUTE.test(pathname);

export const isTeacherReferralPath = pathname => pathname === REFERRAL_CLAIM_PATH
  || pathname === REFERRAL_INVITATION_PATH || pathname === REFERRAL_CONFIRM_PATH
  || isPaymentPath(pathname) || pathname === TEACHERS_PATH || pathname.startsWith(`${TEACHERS_PATH}/`) || SUBSCRIPTION_ROUTE.test(pathname);

export async function handleTeacherReferralApi({ url, method, getAccount, readBody, store, subscriptions, payments, agentKeys, authorization, sessionToken, crossSite }) {
  const claim = url.pathname === REFERRAL_CLAIM_PATH;
  const invitation = url.pathname === REFERRAL_INVITATION_PATH;
  const confirm = url.pathname === REFERRAL_CONFIRM_PATH;
  const checkout = url.pathname === PAYMENT_PATH;
  const inbox = url.pathname === INBOX_PATH;
  const receipt = url.pathname.match(RECEIPT_ROUTE);
  const studentRoute = claim || confirm || checkout;
  const match = url.pathname.match(TEACHER_ROUTE);
  const statements = url.pathname === `${TEACHERS_PATH}/statements`;
  const collection = url.pathname === TEACHERS_PATH;
  const child = match?.[2];
  const subscription = url.pathname.match(SUBSCRIPTION_ROUTE);
  const keys = url.pathname === AGENT_KEYS_PATH;
  const key = url.pathname.match(AGENT_KEY_ROUTE);
  const allowed = keys ? ['GET','POST'] : key ? ['DELETE'] : checkout || receipt?.[2] ? ['POST'] : inbox || receipt ? ['GET'] : invitation ? ['GET'] : claim || collection || statements ? ['GET', 'POST'] : confirm || child || subscription ? ['POST'] : ['GET', 'PATCH'];
  try {
    if (crossSite) throw referralError(403, 'Invalid request origin.');
    if (!studentRoute && !invitation && !collection && !statements && !match && !subscription && !inbox && !receipt && !keys && !key) throw referralError(404, 'Page not found.');
    if (!allowed.includes(method)) {
      return { status:405, body:{ error:'Method not allowed.' }, headers:{ Allow:allowed.join(', ') } };
    }
    let agent;
    if (authorization) {
      if (sessionToken || !(inbox || receipt || statements || child==='payouts')) throw referralError(403,'Payment agent access is restricted to payment operations.');
      agent = await agentKeys.authenticate(authorization);
    }
    if (invitation) return { status:200, body:await store.invitation(url.searchParams.get('code')) };
    const account = agent ? {id:agent.ownerId,isOwner:true} : await getAccount();
    if (!account) throw referralError(401, 'Sign in to continue.');
    if (account.accountType === 'banned' || (studentRoute ? account.isOwner : !account.isOwner)) {
      throw referralError(403, 'This account cannot perform this action.');
    }
    const accountId = referralId(account.id);
    if (key) return {status:200,body:await agentKeys.revoke(accountId,key[1])};
    if (keys && method==='GET') return {status:200,body:await agentKeys.list(accountId)};
    const teacherId = match ? referralId(match[1]) : null;
    let result;
    if (method === 'GET') {
      const expectedAccountId = url.searchParams.get('accountId');
      if (claim && expectedAccountId !== null && referralId(expectedAccountId) !== accountId) {
        throw referralError(409, 'The signed-in account changed.');
      }
      result = inbox ? await payments.list(url.searchParams) : receipt ? await payments.detail(receipt[1]) : claim ? await store.attribution(accountId)
        : statements ? await store.statements(url.searchParams.get('month'))
        : collection ? await store.list(url.searchParams) : await store.detail(teacherId, url.searchParams);
    } else {
      let body;
      try { body = await readBody(); }
      catch (error) {
        if (error.code === 'ETOOBIG') throw referralError(413, 'Request is too large.');
        if (error instanceof SyntaxError) throw referralError(400, 'Enter a valid JSON object.');
        throw error;
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw referralError(400, 'Enter a valid JSON object.');
      if (keys) result = await agentKeys.issue(accountId,body.label);
      else if (checkout) {
        if (referralId(body.accountId) !== accountId) throw referralError(409, 'The signed-in account changed.');
        result = await payments.create(accountId,sessionToken,body);
      } else if (receipt) result = await payments.verify(receipt[1],accountId,sessionToken,body,agent);
      else if (confirm) {
        if (referralId(body.accountId) !== accountId) throw referralError(409, 'The signed-in account changed.');
        result = await store.confirm(accountId, body.code, sessionToken);
      } else if (claim) {
        if (referralId(body.accountId) !== accountId) throw referralError(409, 'The signed-in account changed.');
        // A cached client can recover its saved attribution or discard its
        // automatic claim. Only the confirmation endpoint can create one.
        result = await store.attribution(accountId);
        if (result.status !== 'attributed') throw referralError(404, 'Open the invitation again to confirm it.', 'inactive');
      } else if (subscription) {
        const studentId = referralId(subscription[1]);
        if (body.action === 'grant') result = await subscriptions.grant(studentId,accountId,sessionToken,body);
        else if (body.action === 'offline-exception') result = await subscriptions.setOfflineException(studentId,accountId,sessionToken,body);
        else if (body.action === 'remove-referral') result = await subscriptions.removeReferral(studentId,accountId,sessionToken,body);
        else throw referralError(422, 'Choose a subscription action.');
      } else if (statements) result = await store.statements(body.month,accountId,agent);
      else if (collection) result = await store.create(body);
      else if (child === 'sales') result = await store.recordSale(teacherId, accountId, body);
      else if (child === 'payouts') {
        if (agent && (!body.month || body.reviewedBalance!==true)) throw referralError(422,'Review the prepared monthly statement before recording the payout.');
        result = await store.recordPayout(teacherId, accountId, body, agent);
      }
      else result = await store.update(teacherId, body);
    }
    return { status:200, body:result };
  } catch (error) {
    if (!(error.status >= 400 && error.status < 500)) throw error;
    return { status:error.status, body:{ error:error.message, ...(error.code ? { status:error.code } : {}) } };
  }
}
