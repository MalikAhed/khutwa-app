import assert from 'node:assert/strict';
import test from 'node:test';
import { sendJson } from '../src/server/http.mjs';
import { withEnergyResponse } from '../src/server/energy-response.mjs';
import { withCloudflareEnergyResponse } from '../src/server/cloudflare-energy-response.mjs';

const progress = {
  accountId: 42,
  accepted: [{ id:'queued-answer',gemReward:10 }],
  resources: { energy:0,nextEnergyAt:1234,gems:90,refillAt:567 },
  status: 'browser-energy-limit',
};
const previous = {
  ...progress,
  resources: { hearts:0,nextHeartAt:1234,gems:90,refillAt:567 },
  status: 'browser-heart-limit',
};

test('the Node progress API can serve cached and updated browser tabs', () => {
  function read(headers) {
    let body;
    const api = withEnergyResponse((request,response) => sendJson(response,429,progress));
    api({ headers },{ writeHead(status) {
      assert.equal(status,429);
      return { end(contents) { body = JSON.parse(contents); } };
    }});
    return body;
  }
  assert.deepEqual(read({}),previous);
  assert.deepEqual(read({ 'x-khutwa-energy':'1' }),progress);
});

test('the recovered Worker can translate progress while keeping receipts and cookies', async () => {
  const worker = withCloudflareEnergyResponse({
    fetch: () => Response.json(previous,{
      status:429,
      headers: [
        ['Cache-Control','no-store'],
        ['ETag','"previous"'],
        ['Content-Digest','sha-256=:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=:'],
        ['Set-Cookie','session=example; HttpOnly'],
        ['Set-Cookie','device=example; HttpOnly'],
      ],
    }),
  });
  async function read(path, headers) {
    const response = await worker.fetch(new Request(`https://app.test${path}`,{ headers }));
    assert.equal(response.status,429);
    assert.equal(response.headers.get('Cache-Control'),'no-store');
    assert.deepEqual(response.headers.getSetCookie(),['session=example; HttpOnly','device=example; HttpOnly']);
    const rewritten = path === '/api/progress' && headers['x-khutwa-energy'] === '1';
    assert.equal(response.headers.get('ETag'),rewritten ? null : '"previous"');
    assert.equal(response.headers.has('Content-Digest'),!rewritten);
    return response.json();
  }
  assert.deepEqual(await read('/api/progress',{}),previous);
  assert.deepEqual(await read('/api/progress',{ 'x-khutwa-energy':'1' }),progress);
  assert.deepEqual(await read('/api/auth/session',{ 'x-khutwa-energy':'1' }),previous);
});
