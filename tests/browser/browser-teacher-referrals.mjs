import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { provisionOwner } from '../../scripts/owner-account.mjs';
import { createAppServer } from '../../src/server/app-server.mjs';
import { readRuntimeConfig } from '../../src/server/runtime-config.mjs';
import { findChrome } from './browser-session.mjs';

const directory = await mkdtemp(path.join(tmpdir(), 'khutwa-teacher-browser-'));
const databasePath = path.join(directory, 'accounts.sqlite');
const root = path.resolve('.');
let app, browser;
try {
  const config = readRuntimeConfig({ PORT:'0', LISTEN_HOST:'127.0.0.1', LIVE_RELOAD:'0', ACCOUNTS_DATABASE_PATH:databasePath }, { root });
  app = await createAppServer({ root, config, logger:() => {} });
  await provisionOwner({ databasePath, username:'teacher-admin', password:'Admin1234' });
  const base = `http://127.0.0.1:${await app.listen()}`;
  const owner = await app.accountStore.authenticate('teacher-admin', 'Admin1234');
  const { account:student } = await app.accountStore.createAccount({ username:'Nour-Student', password:'Student123', curriculum:'gaza', path:'scientific' });
  browser = await chromium.launch({ executablePath:await findChrome(), args:['--no-sandbox'] });
  const ownerBrowser = await browser.newContext({ viewport:{ width:1440, height:900 } });
  await ownerBrowser.addCookies([{ name:'tawjihi_session', value:app.accountStore.createSession(owner.id).token, url:base, httpOnly:true, sameSite:'Strict' }]);
  const admin = await ownerBrowser.newPage();
  await admin.goto(`${base}/students`);
  assert.equal(await admin.locator('html').getAttribute('lang'), 'en');
  await admin.locator('[data-dashboard-page="teachers"]').click();
  await admin.getByRole('button', { name:'Add teacher' }).click();
  const editor = admin.locator('[data-teacher-dialog="teacher-editor"]');
  await editor.getByLabel('Teacher name').fill('Ms. Casey');
  await editor.getByLabel('Commission (%)').fill('12.5');
  await editor.getByRole('button', { name:'Create link' }).click();
  const details = admin.locator('[data-teacher-dialog="teacher-details"]');
  const referralLink = details.getByLabel('Referral link');
  await referralLink.waitFor();
  const invite = new URL(await referralLink.inputValue());
  const code = invite.searchParams.get('ref');
  assert.match(code, /^[a-f0-9]{32}$/);
  assert.equal(invite.origin, base);

  const learnerBrowser = await browser.newContext({ viewport:{ width:390, height:844 }, reducedMotion:'reduce' });
  await learnerBrowser.route('https://wa.me/**', route => route.fulfill({ contentType:'text/html', body:'<title>WhatsApp fixture</title>' }));
  const learner = await learnerBrowser.newPage();
  await learner.goto(invite.href);
  await learner.locator('.visitor-landing [data-flow="sign-in"]').click();
  const login = learner.locator('[data-sign-in-form]');
  await login.waitFor();
  assert.equal(new URL(learner.url()).searchParams.has('ref'), false);
  assert.deepEqual(await app.accountStore.teacherReferrals.attribution(Number(student.id)), { status:'unattributed' });
  await learner.reload();
  await login.locator('[name="identifier"]').fill(student.username);
  await login.locator('[name="password"]').fill('Student123');
  await login.locator('button[type="submit"]').click();
  const offer = learner.locator('[data-super-referral-offer]');
  await offer.click();
  const assertHandoff = async selector => {
    const popup = learnerBrowser.waitForEvent('page');
    await learner.locator(selector).click();
    const chat = await popup;
    try {
      await chat.waitForURL('https://wa.me/**');
      const message = new URL(chat.url()).searchParams.get('text');
      assert.ok(message.includes(`معرّف الحساب: ${student.id}`));
      assert.ok(message.includes(`رمز إحالة المعلّم: ${code}`));
    } finally { await chat.close(); }
    await learner.bringToFront();
  };
  await assertHandoff('[data-super-subscribe]');
  await learner.reload();
  await offer.click();
  await learner.locator('input[value="one-subject"]').check();
  await learner.locator('[data-super-choose-subjects]').click();
  await learner.locator('[name="super-subject"]').first().check();
  await assertHandoff('[data-super-picker-continue]');

  await details.getByRole('button', { name:'Close' }).click();
  const directorySearch = admin.getByRole('searchbox', { name:'Search teachers' });
  await directorySearch.fill(student.id);
  const teacherSearch = admin.waitForResponse(response => response.url().includes(`search=${student.id}`) && response.ok());
  await directorySearch.press('Enter');
  await teacherSearch;
  await admin.getByRole('button', { name:'View Ms. Casey' }).click();
  await details.getByRole('button', { name:`Record sale for ${student.username}` }).click();
  await editor.getByLabel('Plan').fill('Annual, all subjects');
  await editor.getByLabel('Amount received (ILS)').fill('100');
  await editor.getByLabel('Payment reference').fill('confirmed-annual-sale');
  await editor.getByRole('button', { name:'Record sale' }).click();
  await details.getByText('Sale recorded.').waitFor();
  assert.match(await details.getByRole('table', { name:'Subscription sales' }).innerText(), /12\.50/);
  await details.getByRole('button', { name:'Record payout' }).click();
  await editor.getByLabel('Transfer reference').fill('confirmed-teacher-transfer');
  await editor.getByRole('button', { name:'Record payout' }).click();
  await details.getByText('Payout recorded.').waitFor();
  assert.match(await details.getByRole('table', { name:'Teacher payouts' }).innerText(), /confirmed-teacher-transfer/);

  for (const width of [1440, 390]) {
    await admin.setViewportSize({ width, height:900 });
    assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await details.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
  }
  console.log('Teacher referral browser flow passed with separate student and owner sessions.');
} finally {
  await browser?.close();
  await app?.close();
  await rm(directory, { recursive:true, force:true });
}
