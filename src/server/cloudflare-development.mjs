import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { hasJsonContentType, readJsonBody, sendJson } from './http.mjs';
import { renderStudentDashboard } from './student-dashboard.mjs';
import { ENERGY_RESPONSE_HEADER } from './energy-response.mjs';
import { DEVICE_COOKIE, readCookie } from './browser-registration.mjs';

const COOKIE = 'khutwa_cloudflare_session';
const MAX_OFFLINE_AGE = 30 * 24 * 60 * 60 * 1000;
const digest = token => createHash('sha256').update(token).digest('hex');
const profile = account => account && Object.fromEntries(
  ['id', 'username', 'displayName', 'accountType', 'curriculum', 'path', 'isOwner', 'offlineReconnectExempt', 'subscriptionSubjects', 'subscriptionExpiresAt', 'subscriptionPeriods', 'subscriptionFinalExpiresAt']
    .filter(key => Object.hasOwn(account, key)).map(key => [key, account[key]]));

const dashboardHeaders = {
  'Content-Type':'text/html; charset=utf-8',
  'Cache-Control':'no-store',
  'Content-Security-Policy':"frame-ancestors 'none'",
  'X-Frame-Options':'DENY',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
};

const dashboardUnavailable = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Admin dashboard unavailable</title>
<style>
body { margin: 0; background: #f5f7f9; color: #263442; font: 16px/1.5 system-ui, sans-serif; }
main { box-sizing: border-box; max-width: 32rem; margin: 12vh auto 0; padding: 0 24px; }
h1 { font-size: 1.75rem; line-height: 1.2; }
a { display: inline-flex; align-items: center; min-height: 44px; color: #1769c2; font-weight: 650; }
</style></head>
<body><main><h1>Admin dashboard unavailable</h1>
<p>The account server could not be reached. Try connecting again in a moment.</p>
<a href="/students">Try again</a></main></body></html>`;

// Development only: the website remains local; account requests use the existing
// Cloudflare backend. No passwords, session tokens or student lists are cached.
export async function createCloudflareDevelopmentBackend({ cachePath,
  origin = 'https://khutwaa.pages.dev', fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
  let profiles = {};
  try { profiles = JSON.parse(await readFile(cachePath, 'utf8')); } catch { /* First use or unavailable cache. */ }
  if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) profiles = {};
  let writes = Promise.resolve();
  const persist = () => {
    const contents = JSON.stringify(profiles);
    writes = writes.catch(() => {}).then(async () => {
      await mkdir(path.dirname(cachePath), { recursive:true });
      await writeFile(cachePath + '.tmp', contents, { mode:0o600 });
      await rename(cachePath + '.tmp', cachePath);
    });
    return writes.catch(() => {}); // Offline caching must never break online sign-in.
  };
  const tokenFrom = cookie => new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`).exec(cookie || '')?.[1];

  return async (request, response) => {
    const local = new URL(request.url, `http://${request.headers.host}`);
    // Isolate real account browser storage from the old localhost test database.
    if (local.hostname === 'localhost') {
      local.hostname = '127.0.0.1';
      response.writeHead(307, { Location:local.href, 'Cache-Control':'no-store' }).end();
      return true;
    }
    if (local.hostname !== '127.0.0.1') {
      sendJson(response, 403, { status:'forbidden' });
      return true;
    }
    if (!local.pathname.startsWith('/api/') && local.pathname !== '/students') return false;
    if (request.headers['sec-fetch-site'] === 'cross-site'
      || request.headers.origin && request.headers.origin !== local.origin) {
      sendJson(response, 403, { status:'forbidden' });
      return true;
    }
    const token = tokenFrom(request.headers.cookie);
    const key = token ? digest(token) : null;
    const target = new URL(origin);
    target.pathname = local.pathname;
    target.search = local.search;
    const headers = new Headers({ Accept:local.pathname === '/students' ? 'text/html' : 'application/json', Origin:target.origin });
    const device = readCookie(request.headers.cookie);
    const cookiesToForward = [token && `tawjihi_session=${token}`, device && `${DEVICE_COOKIE}=${device}`].filter(Boolean);
    if (cookiesToForward.length) headers.set('Cookie', cookiesToForward.join('; '));
    if (request.headers['user-agent']) headers.set('User-Agent', request.headers['user-agent']);
    if (request.headers['x-progress-owner']) headers.set('X-Progress-Owner', request.headers['x-progress-owner']);
    if (request.headers[ENERGY_RESPONSE_HEADER] === '1') headers.set(ENERGY_RESPONSE_HEADER,'1');
    const hasBody = !['GET', 'HEAD'].includes(request.method)
      && (Number(request.headers['content-length']) > 0 || request.headers['transfer-encoding']);
    if (hasBody && !hasJsonContentType(request)) {
      sendJson(response, 415, { status:'invalid', error:'حدّث الصفحة وحاول مجددًا.' });
      return true;
    }
    const body = hasBody ? JSON.stringify(await readJsonBody(request)) : undefined;
    if (request.headers['content-type']) headers.set('Content-Type', request.headers['content-type']);
    const dashboard = local.pathname === '/students' && request.method === 'GET';
    const ownerRead = dashboard || request.method === 'GET' && local.pathname.startsWith('/api/owner/');
    let upstream, bytes;
    for (let attempt = 0; attempt < (ownerRead ? 2 : 1); attempt++) {
      try {
        const result = await fetchImpl(target, { method:request.method, headers, body,
          redirect:'manual', signal:AbortSignal.timeout(timeoutMs) });
        if (result.status >= 500) {
          await result.body?.cancel();
          continue;
        }
        bytes = Buffer.from(await result.arrayBuffer());
        upstream = result;
        break;
      } catch { /* Use the offline response if the attempts fail. */ }
    }
    if (!upstream) {
      const cached = key && profiles[key];
      if (dashboard) {
        response.writeHead(503, dashboardHeaders).end(dashboardUnavailable);
      } else if (local.pathname === '/api/app-state' && request.method === 'GET') {
        sendJson(response, 200, { resetId:null, offline:true });
      } else if (local.pathname === '/api/auth/session' && request.method === 'GET') {
        const account = cached && (cached.account?.offlineReconnectExempt === true || Date.now() - cached.verifiedAt < MAX_OFFLINE_AGE)
          ? { ...cached.account, isOwner:false } : null;
        sendJson(response, 200, { account, offline:true });
      } else if (local.pathname === '/api/auth/sign-out' && request.method === 'POST') {
        if (key) { delete profiles[key]; await persist(); }
        sendJson(response, 200, { status:'signed-out' }, { 'Set-Cookie':`${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` });
      } else sendJson(response, 503, { status:'unavailable', error:'الاتصال غير متاح الآن. تقدّمك محفوظ محليًا وسيُزامَن عند عودة الإنترنت.' });
      return true;
    }

    // The upstream still authorizes the owner page; only its HTML is local.
    // This keeps local UI edits visible without changing live auth or records.
    const replaceDashboard = dashboard && upstream.status === 200;
    const upstreamContentType = upstream.headers.get('Content-Type');
    if (replaceDashboard) {
      if (upstreamContentType?.split(';', 1)[0].trim().toLowerCase() !== 'text/html') {
        response.writeHead(503, dashboardHeaders).end(dashboardUnavailable);
        return true;
      }
      bytes = Buffer.from(renderStudentDashboard());
    }
    const cookies = upstream.headers.getSetCookie().map(cookie => cookie
      .replace(/^tawjihi_session=/, `${COOKIE}=`).replace(/;\s*Secure\b/ig, '').replace(/;\s*Domain=[^;]+/ig, ''));
    const sessionToken = cookies.map(tokenFrom).find(Boolean) || token;
    if (local.pathname.startsWith('/api/auth/')) {
      let result;
      try { result = JSON.parse(bytes.toString()); } catch { /* Forward the actual response below. */ }
      if (upstream.ok && result?.account && sessionToken) {
        profiles[digest(sessionToken)] = { account:profile(result.account), verifiedAt:Date.now() };
        await persist();
      } else if (key && (upstream.status === 401 || upstream.status === 403
        || upstream.ok && (result?.account === null || result?.status === 'signed-out'))) {
        delete profiles[key]; await persist();
      }
    }
    const outgoing = replaceDashboard ? { ...dashboardHeaders }
      : { 'Content-Type':upstreamContentType || 'application/json', 'Cache-Control':'no-store' };
    if (cookies.length) outgoing['Set-Cookie'] = cookies;
    const location = upstream.headers.get('location');
    if (location) {
      const redirect = new URL(location, target);
      outgoing.Location = redirect.origin === target.origin ? local.origin + redirect.pathname + redirect.search + redirect.hash : redirect.href;
    }
    response.writeHead(upstream.status, outgoing).end(bytes);
    return true;
  };
}
