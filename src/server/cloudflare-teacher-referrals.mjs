import { READ_OFFLINE_EXCEPTION } from './offline-exceptions.mjs';
import { createPaymentAgentKeys } from './payment-agent-keys.mjs';
import {createPaymentRequestStore} from './payment-requests.mjs';
import { handleTeacherReferralApi,isPaymentPath,isTeacherReferralPath,STUDENT_DETAIL_ROUTE } from './teacher-referral-api.mjs';
import { createTeacherReferralStore, referralError } from './teacher-referral-store.mjs';
import { createStudentSubscriptionStore } from './student-subscription-grants.mjs';
import { getSessionToken } from './auth-api.mjs';

function rejectOrigin(request, url) {
  const origin = request.headers.get('Origin');
  return request.headers.get('Sec-Fetch-Site') === 'cross-site' || Boolean(origin && origin !== url.origin);
}

async function readBody(request) {
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw referralError(415, 'Send JSON for this request.');
  }
  if (!request.body) throw new SyntaxError('Missing body');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let json = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 8192) {
        await reader.cancel();
        throw referralError(413, 'Request is too large.');
      }
      json += decoder.decode(value, { stream:true });
    }
    return JSON.parse(json + decoder.decode());
  } finally { reader.releaseLock(); }
}

// Reuse the current Worker for authentication and leave unrelated routes and
// Durable Objects with their existing owners. The new tables live in ACCOUNTS.
export function withTeacherReferrals(original, {paymentsOnly=false} = {}) {
  return {
    ...original,
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      const profile = request.method === 'GET' && url.pathname.match(STUDENT_DETAIL_ROUTE);
      if ((request.method === 'GET' && url.pathname === '/api/auth/session') ||
          (request.method === 'POST' && url.pathname === '/api/auth/sign-in')) {
        const response = await original.fetch(request,env,ctx);
        if (!response.ok) return response;
        const payload = await response.clone().json();
        if (!payload.account || payload.account.isOwner) return response;
        const rule = await env.ACCOUNTS.prepare(READ_OFFLINE_EXCEPTION).bind(Number(payload.account.id)).first();
        if (rule?.enabled !== 1) return response;
        payload.account.offlineReconnectExempt = true;
        const headers = new Headers(response.headers);
        headers.delete('Content-Length');
        headers.delete('Content-Encoding');
        return Response.json(payload,{status:response.status,headers});
      }
      if (paymentsOnly && !profile && !url.pathname.startsWith('/api/owner/teachers') && !isPaymentPath(url.pathname) && !/^\/api\/owner\/students\/[1-9]\d*\/subscription$/.test(url.pathname)) return original.fetch(request,env,ctx);
      if (!profile && !isTeacherReferralPath(url.pathname)) return original.fetch(request, env, ctx);
      const headers = { 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' };
      try {
        const subscriptions = createStudentSubscriptionStore(env.ACCOUNTS);
        if (profile) {
          const response = await original.fetch(request,env,ctx);
          if (!response.ok) return response;
          const student = await response.json();
          const subscriptionBilling = await subscriptions.info(Number(profile[1]));
          const profileHeaders = new Headers(response.headers);
          profileHeaders.delete('Content-Length');
          profileHeaders.delete('Content-Encoding');
          return Response.json({...student,subscriptionBilling},{headers:profileHeaders});
        }
        const result = await handleTeacherReferralApi({ url, method:request.method, crossSite:rejectOrigin(request, url),
          authorization:request.headers.get('Authorization'), agentKeys:createPaymentAgentKeys(env.ACCOUNTS),
          store:createTeacherReferralStore(env.ACCOUNTS), subscriptions, payments:createPaymentRequestStore(env.ACCOUNTS,subscriptions), readBody:() => readBody(request),
          sessionToken:getSessionToken({headers:{cookie:request.headers.get('Cookie') || ''}}),
          async getAccount() {
            const sessionHeaders = new Headers(request.headers);
            sessionHeaders.delete('Content-Length');
            sessionHeaders.delete('Content-Type');
            const session = await original.fetch(new Request(new URL('/api/auth/session', url), { headers:sessionHeaders }), env, ctx);
            if ([401, 403].includes(session.status)) {
              void session.body?.cancel();
              throw referralError(session.status, 'Sign in with an authorized account to continue.');
            }
            if (!session.ok) {
              void session.body?.cancel();
              throw new Error('Account service unavailable.');
            }
            return (await session.json()).account;
          },
        });
        return Response.json(result.body, { status:result.status, headers:{ ...headers, ...result.headers } });
      } catch (error) {
        console.error('Teacher referrals unavailable', error);
        return Response.json({ error:'Teacher referrals are temporarily unavailable. Try again.' }, { status:503, headers });
      }
    },
  };
}
