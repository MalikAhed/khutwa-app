import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCloudflareDevelopmentBackend } from '../src/server/cloudflare-development.mjs';

const account = { id:'live-42', username:'owner', accountType:'free', curriculum:'gaza', path:'scientific', isOwner:true, phone:'private-phone' };
const cookie = 'khutwa_cloudflare_session=verified-token';

test('real account proxy preserves admin access, isolates old local cookies and blocks cross-site requests', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'khutwa-cloudflare-proxy-'));
  const cachePath = path.join(directory, 'profiles.json');
  const calls = [];
  let offline = false, expired = false, dashboardStatus = 200, dashboardType = 'text/html';
  let nextFailure;
  const fetchImpl = async (url, options) => {
    calls.push({ url:String(url), options });
    if (offline) throw new TypeError('Network unavailable');
    if (nextFailure?.path === url.pathname) {
      const {status} = nextFailure;
      nextFailure = null;
      if (status) return new Response('Temporary outage', {status});
      throw new TypeError('Connection lost');
    }
    if (url.pathname === '/students') return new Response('upstream dashboard', { status:dashboardStatus, headers:{'Content-Type':dashboardType, ...(dashboardStatus === 302 ? {Location:'/?flow=sign-in'} : {})} });
    if (url.pathname === '/api/auth/sign-in') return Response.json({ account }, {
      headers:{'Set-Cookie':'tawjihi_session=verified-token; Path=/; HttpOnly; Secure; SameSite=Strict'} });
    return Response.json({ account:expired ? null : account });
  };
  let backend = await createCloudflareDevelopmentBackend({ cachePath, fetchImpl });
  const server = createServer(async (request, response) => {
    if (!await backend(request, response)) response.writeHead(200).end('local frontend');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive:true, force:true }); });
  const request = (url, options = {}) => fetch(base + url, { ...options,
    headers:{ Cookie:cookie, ...(options.body ? {'Content-Type':'application/json'} : {}), ...options.headers } });
  const requestHost = (url, host) => new Promise((resolve, reject) => {
    const outgoing = httpRequest(base + url, { headers:{ Host:host } }, incoming => {
      incoming.resume(); incoming.on('end', () => resolve({ status:incoming.statusCode, headers:incoming.headers }));
    });
    outgoing.on('error', reject); outgoing.end();
  });

  const signedIn = await request('/api/auth/sign-in', { method:'POST', body:JSON.stringify({ identifier:'owner',password:'secret-not-cached' }) });
  assert.equal((await signedIn.json()).account.isOwner, true);
  assert.match(signedIn.headers.get('set-cookie'), /^khutwa_cloudflare_session=verified-token;/);
  assert.doesNotMatch(signedIn.headers.get('set-cookie'), /; Secure/);
  const dashboardResponse = await request('/students');
  assert.equal(dashboardResponse.headers.get('Content-Security-Policy'), "frame-ancestors 'none'");
  assert.equal(dashboardResponse.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(dashboardResponse.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(dashboardResponse.headers.get('Referrer-Policy'), 'no-referrer');
  const dashboard = await dashboardResponse.text();
  assert.match(dashboard, /id="student-search"/);
  assert.match(dashboard, /class="sidebar"/);
  assert.doesNotMatch(dashboard, /upstream dashboard/);
  assert.equal(calls.at(-1).url, 'https://khutwaa.pages.dev/students');

  dashboardType = 'text/html+unexpected';
  const invalidDashboard = await request('/students');
  assert.equal(invalidDashboard.status, 503);
  assert.doesNotMatch(await invalidDashboard.text(), /student-search|upstream dashboard/);
  dashboardType = 'text/html';
  assert.equal(calls.at(-1).options.headers.get('cookie'), 'tawjihi_session=verified-token');
  const beforeRetry = calls.length;
  nextFailure = {path:'/students', status:503};
  assert.match(await (await request('/students')).text(), /id="student-search"/);
  assert.equal(calls.length, beforeRetry + 2, 'the owner page retries a transient upstream outage once');
  nextFailure = {path:'/api/owner/students'};
  assert.equal((await request('/api/owner/students')).status, 200);
  assert.equal(calls.length, beforeRetry + 4, 'a read-only owner API call retries a connection failure once');
  dashboardStatus = 403;
  const beforeDenied = calls.length;
  const denied = await request('/students');
  assert.equal(denied.status, 403);
  assert.equal(await denied.text(), 'upstream dashboard', 'local HTML never replaces a failed owner access check');
  assert.equal(calls.length, beforeDenied + 1, 'authorization failures are final');
  dashboardStatus = 302;
  const signInRedirect = await request('/students', {redirect:'manual'});
  assert.equal(signInRedirect.status, 302);
  assert.equal(signInRedirect.headers.get('location'), base + '/?flow=sign-in');
  dashboardStatus = 200;
  await request('/api/auth/session', { headers:{ Cookie:'tawjihi_session=old-test-token' } });
  assert.equal(calls.at(-1).options.headers.get('cookie'), null);
  const count = calls.length;
  assert.equal((await request('/api/progress', { method:'POST',headers:{ Origin:'https://unrelated.example' },body:'{}' })).status, 403);
  assert.equal((await requestHost('/api/auth/session', 'unrelated.example')).status, 403);
  assert.equal(calls.length, count);
  await request('/api/progress', { headers:{ 'X-Khutwa-Energy':'1' } });
  assert.equal(calls.at(-1).options.headers.get('X-Khutwa-Energy'), '1');
  const redirect = await requestHost('/?page=learn', `localhost:${server.address().port}`);
  assert.equal(redirect.headers.location, base + '/?page=learn');
  const saved = await readFile(cachePath, 'utf8');
  for (const secret of ['verified-token','secret-not-cached','private-phone','owner dashboard']) assert.ok(!saved.includes(secret));

  offline = true;
  backend = await createCloudflareDevelopmentBackend({ cachePath, fetchImpl });
  const restored = await (await request('/api/auth/session')).json();
  assert.equal(restored.account.id, account.id, 'the verified identity survives a development server restart');
  assert.equal((await request('/api/auth/sign-in', { method:'POST',headers:{ 'Content-Type':'text/plain' },body:'{}' })).status, 415);
  assert.equal(restored.account.isOwner, false, 'admin actions require the online backend');
  const unavailable = await request('/students');
  assert.equal(unavailable.status, 503);
  assert.match(unavailable.headers.get('content-type'), /^text\/html/);
  const recoveryPage = await unavailable.text();
  assert.match(recoveryPage, /href="\/students">Try again/);
  assert.doesNotMatch(recoveryPage, /id="student-search"/);
  const beforeWrites = calls.length;
  assert.equal((await request('/api/progress', { method:'POST',body:'{}' })).status, 503, 'offline saves remain in the browser outbox');
  assert.equal((await request('/api/auth/sign-in', { method:'POST',body:'{}' })).status, 503, 'new passwords cannot be authenticated offline');
  assert.equal(calls.length, beforeWrites + 2, 'each write is forwarded once');
  assert.equal((await (await request('/api/app-state')).json()).resetId, null);
  assert.equal((await (await request('/api/auth/session', { headers:{ Cookie:'khutwa_cloudflare_session=unknown' } })).json()).account, null);

  offline = false; expired = true;
  assert.equal((await (await request('/api/auth/session')).json()).account, null);
  offline = true;
  assert.equal((await (await request('/api/auth/session')).json()).account, null, 'expired accounts cannot revive from the offline cache');
  offline = false; expired = false;
  await request('/api/auth/session');
  offline = true;
  const signedOut = await request('/api/auth/sign-out', { method:'POST' });
  assert.equal((await signedOut.json()).status, 'signed-out');
  assert.match(signedOut.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await (await request('/api/auth/session')).json()).account, null);
});
