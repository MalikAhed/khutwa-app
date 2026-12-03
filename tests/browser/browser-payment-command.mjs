import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright';
import {provisionOwner} from '../../scripts/owner-account.mjs';
import {createAppServer} from '../../src/server/app-server.mjs';
import {readRuntimeConfig} from '../../src/server/runtime-config.mjs';
import {findChrome} from './browser-session.mjs';

const root = path.resolve('.');
const directory = await mkdtemp(path.join(tmpdir(),'payment-command-'));
const databasePath = path.join(directory,'accounts.sqlite');
let app, browser;
try {
  const config = readRuntimeConfig({PORT:'0',LISTEN_HOST:'127.0.0.1',LIVE_RELOAD:'0',ACCOUNTS_DATABASE_PATH:databasePath},{root});
  app = await createAppServer({root,config,logger:()=>{}});
  const base = 'http://127.0.0.1:' + await app.listen();
  await provisionOwner({databasePath,username:'command-owner',password:'Owner1234'});
  const owner = await app.accountStore.authenticate('command-owner','Owner1234');
  const {account} = await app.accountStore.createAccount({username:'command-student',password:'Student123',curriculum:'gaza',path:'scientific'});
  const session = id => app.accountStore.createSession(id).token;
  const order = await fetch(base + '/api/payment-requests',{method:'POST',
    headers:{Cookie:'tawjihi_session=' + session(account.id),'Content-Type':'application/json'},
    body:JSON.stringify({accountId:account.id,requestId:crypto.randomUUID(),subscriptionSubjects:['physics','ict'],provider:'palpay',amountMinor:3000,replyPhone:'+970590001111'})});
  assert.equal(order.status,200);
  const {orderCode} = await order.json();
  assert.match(orderCode,/^KW-\d{6,}$/);
  browser = await chromium.launch({executablePath:await findChrome(),args:['--no-sandbox']});
  const context = await browser.newContext();
  await context.addCookies([{name:'tawjihi_session',value:session(owner.id),url:base}]);
  const page = await context.newPage();
  await page.goto(base + '/students');
  await page.bringToFront();
  const disclosure = page.locator('#payment-agent-access');
  await disclosure.locator('summary').press('Enter');
  await disclosure.getByText('No payment agent keys.').waitFor();
  await disclosure.getByLabel('Agent name').fill('Personal assistant');
  await disclosure.getByRole('button',{name:'Create key'}).click();
  const oneTimeKey = disclosure.getByLabel('One-time key');
  await oneTimeKey.waitFor();
  assert.match(await oneTimeKey.inputValue(),/^kwpa_[A-Za-z0-9_-]{43}$/);
  for (const width of [390,1280]) {
    await page.setViewportSize({width,height:800});
    assert.ok(await disclosure.evaluate(el => el.scrollWidth <= el.clientWidth));
  }
  await disclosure.locator('summary').click();
  await disclosure.locator('summary').click();
  await disclosure.getByRole('button',{name:'Revoke Personal assistant'}).waitFor();
  assert.equal(await oneTimeKey.inputValue(),'');
  await disclosure.getByRole('button',{name:'Revoke Personal assistant'}).click();
  await disclosure.getByText(/Personal assistant · Revoked/).waitFor();
  await page.locator('[data-dashboard-page="payments"]').click();
  const detail = page.locator('[data-payment-detail]');
  await page.getByLabel('Request number').fill(orderCode);
  await page.getByRole('button',{name:'Find request'}).click();
  await detail.getByLabel('Transaction reference').fill('73592');
  await detail.getByRole('button',{name:'Approve payment and grant access'}).click();
  await detail.getByRole('heading',{name:'Verified receipt'}).waitFor();
  await page.getByRole('button',{name:'Receipt history'}).click();
  await page.locator('[data-payment-rows] button').filter({hasText:orderCode}).click();
  await detail.getByRole('heading',{name:'Verified receipt'}).waitFor();
  const outbound = detail.locator('[data-send-reply]');
  assert.equal(new URL(await outbound.getAttribute('href')).pathname,'/970590001111');
  assert.match(await outbound.innerText(),/\+970590001111/);
  const replyText = await detail.locator('[data-payment-reply]').inputValue();
  const url = new URL(await outbound.getAttribute('href'));
  assert.equal(url.pathname,'/970590001111');
  assert.equal(url.searchParams.get('text'),replyText);
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:base});
  await detail.getByRole('button',{name:'Copy reply'}).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()),replyText);
  for (const width of [390,1280]) {
    await page.setViewportSize({width,height:800});
    assert.ok(await detail.evaluate(el => el.scrollWidth <= el.clientWidth));
  }
  await context.route('https://wa.me/**',route => route.fulfill({contentType:'text/html',body:'Draft fixture'}));
  const draftOpened = page.waitForEvent('popup');
  await outbound.click();
  const draft = await draftOpened;
  await draft.waitForURL(url.href);
  await draft.close();
  await context.route('**/api/owner/payment-requests/' + orderCode,async route => {
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),replyPhone:null}});
  });
  await page.getByRole('button',{name:'Find request'}).click();
  await detail.getByText('No WhatsApp number provided.').waitFor();
  assert.equal(await outbound.count(),0);
  await detail.getByRole('button',{name:'Copy reply'}).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()),replyText);
  console.log('Payment receipt WhatsApp draft and clipboard fallback passed.');
} finally {
  await browser?.close();
  await app?.close();
  await rm(directory,{recursive:true,force:true});
}
