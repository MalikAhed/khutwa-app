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
  await page.locator('[data-dashboard-page="payments"]').click();
  await page.locator('[data-payment-helper] summary').click();
  const command = async text => {
    await page.getByLabel('Command',{exact:true}).fill(text);
    await page.getByRole('button',{name:'Run command'}).click();
  };
  const detail = page.locator('[data-payment-detail]');
  const verify = detail.getByRole('button',{name:'Approve payment and grant access'});
  const example = 'I received ₪30 through PalPay for ' + orderCode + ', transfer reference 73592. Grant access';
  await command(example.replace('PalPay','Jawwal Pay'));
  await detail.getByText(/does not match/).waitFor();
  assert.equal(await verify.count(),0);
  await command(example);
  await verify.waitFor();
  assert.equal(await detail.getByLabel('Transaction reference').inputValue(),'73592');
  assert.equal(await detail.getByLabel('Received amount (ILS)').inputValue(),'30');
  const details = () => context.request.get(base + '/api/owner/payment-requests/' + orderCode).then(r => r.json());
  assert.equal((await details()).status,'pending');
  const pasted = `طلب اشتراك خطوة سوبر
رقم الطلب: ${orderCode}

اسم الطالب: سارة
معرّف الحساب: 999
الخطة: جميع المواد
المواد: جميع المواد
المدة: سنة
المبلغ: 900 شيكل
طريقة الدفع: جوّال باي
مرجع التحويل: 99999
امنح الحساب الاشتراك وأرسل رسالة للطالب ${orderCode}`;
  await command(pasted + '\nKW-222222');
  await page.getByText(/exactly one distinct order code/).waitFor();
  assert.equal(await verify.count(),0);
  await command(pasted);
  await verify.waitFor();
  assert.match(await detail.innerText(),/command-student/);
  assert.doesNotMatch(await detail.innerText(),/سارة|99999|جميع المواد/);
  assert.equal(await detail.getByLabel('Transaction reference').inputValue(),'');
  assert.equal(await detail.getByLabel('Received amount (ILS)').inputValue(),'');
  const provider = detail.getByLabel('Provider in your transfer record');
  await provider.selectOption('jawwal-pay');
  await detail.getByLabel('Received amount (ILS)').fill('30');
  await detail.getByLabel('Transaction reference').fill('73592');
  await verify.click();
  await detail.getByText(/provider does not match/).waitFor();
  assert.equal((await details()).status,'pending');
  await provider.selectOption('palpay');
  await verify.click();
  await detail.getByRole('heading',{name:'Verified receipt'}).waitFor();
  assert.equal((await details()).reference,'73592');
  await command(pasted);
  await detail.getByRole('heading',{name:'Verified receipt'}).waitFor();
  assert.match(await detail.locator('[data-payment-reply]').inputValue(),/command-student/);
  assert.equal(await verify.count(),0);
  const outbound = detail.locator('[data-send-reply]');
  assert.equal(new URL(await outbound.getAttribute('href')).pathname,'/970590001111');
  const phone = detail.locator('[data-reply-form] input[name=phone]');
  assert.equal(await phone.inputValue(),'+970590001111');
  await phone.fill('123');
  assert.equal(await outbound.isHidden(),true);
  await phone.fill('+٩٧٠ ٥٩ ١٢٣ ٤٥٦٧');
  const replyText = await detail.locator('[data-payment-reply]').inputValue();
  const url = new URL(await outbound.getAttribute('href'));
  assert.equal(url.pathname,'/970591234567');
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
  await phone.fill('');
  assert.equal(await outbound.getAttribute('href'),null);
  console.log('Owner payment command resolved the exact order, required confirmation and returned the stored receipt on retry.');
} finally {
  await browser?.close();
  await app?.close();
  await rm(directory,{recursive:true,force:true});
}
