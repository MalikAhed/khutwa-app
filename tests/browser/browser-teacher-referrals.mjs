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
  const { account:sibling } = await app.accountStore.createAccount({ username:'Sibling-Student', password:'Student123', curriculum:'gaza', path:'scientific' });
  const store = app.accountStore.teacherReferrals;
  browser = await chromium.launch({ executablePath:await findChrome(), args:['--no-sandbox'] });
  const ownerBrowser = await browser.newContext({ viewport:{ width:1440, height:900 } });
  await ownerBrowser.addCookies([{ name:'tawjihi_session', value:app.accountStore.createSession(owner.id).token, url:base, httpOnly:true, sameSite:'Strict' }]);
  const admin = await ownerBrowser.newPage();
  await admin.goto(`${base}/students`);
  assert.equal(await admin.locator('html').getAttribute('lang'), 'en');
  await admin.locator('[data-dashboard-page="teachers"]').click();
  for (const label of ['Linked students', 'New signups', 'Paid sales']) {
    await admin.locator('dt').filter({ hasText:label }).waitFor();
  }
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

  const { teacher:alternate } = await store.create({ name:'Ms. Taylor', rateBps:1250, requestId:crypto.randomUUID() });
  const { teacher:inactive } = await store.create({ name:'Ms. Morgan', rateBps:1250, requestId:crypto.randomUUID() });
  await store.update(inactive.id, { ...inactive, active:false });
  const alternateInvite = new URL(`/?ref=${alternate.code}`, base);
  const inactiveInvite = new URL(`/?ref=${inactive.code}`, base);

  const learnerBrowser = await browser.newContext({ viewport:{ width:390, height:844 }, reducedMotion:'reduce' });
  await learnerBrowser.route('https://wa.me/**', route => route.fulfill({ contentType:'text/html', body:'<title>WhatsApp fixture</title>' }));
  const learner = await learnerBrowser.newPage();
  const invitation = learner.locator('[data-referral-invitation]');
  const confirm = learner.locator('[data-referral-confirm]');
  const skip = learner.locator('[data-referral-skip]');
  const noAttribution = async account =>
    assert.equal((await store.attribution(Number(account.id))).status, 'unattributed');
  const teacherVisible = name => invitation.locator('bdi').filter({ hasText:name }).waitFor();
  const openInvite = async link => {
    await Promise.all([
      learner.waitForResponse(response => new URL(response.url()).searchParams.get('code') === link.searchParams.get('ref')
        && response.url().startsWith(`${base}/api/referrals/invitation?`)),
      learner.goto(link.href),
    ]);
  };
  const signIn = async account => {
    const login = learner.locator('[data-sign-in-form]');
    if (!await login.isVisible()) await learner.locator('.visitor-landing [data-flow="sign-in"]').click();
    await login.locator('[name="identifier"]').fill(account.username);
    await login.locator('[name="password"]').fill('Student123');
    await login.locator('button[type="submit"]').click();
  };

  await openInvite(invite);
  assert.equal(new URL(learner.url()).searchParams.has('ref'), false);
  await noAttribution(student);
  await openInvite(inactiveInvite);
  await learner.reload();
  await signIn(sibling);
  await confirm.waitFor();
  await teacherVisible('Ms. Casey');
  assert.match(await invitation.innerText(), /Sibling-Student/);
  assert.doesNotMatch(await invitation.innerText(), /استخدم حسابك الخاص|use your own account/i);
  await noAttribution(sibling);
  await skip.click();
  await confirm.waitFor({ state:'hidden' });
  await learner.reload();
  await learner.locator('[data-mobile-profile]').waitFor();
  assert.equal(await confirm.isVisible(), false);
  await noAttribution(sibling);

  await openInvite(alternateInvite);
  await confirm.waitFor();
  await teacherVisible('Ms. Taylor');
  const { teacher:pausedAlternate } = await store.update(alternate.id, { ...alternate, active:false });
  await confirm.focus();
  assert.equal(await confirm.evaluate(button => button === document.activeElement), true);
  await confirm.press('Enter');
  await invitation.getByText('دعوة المعلّم غير متاحة الآن.').waitFor();
  assert.equal(await confirm.isVisible(), false);
  await noAttribution(sibling);
  await invitation.locator('[data-referral-dismiss]').click();
  await invitation.waitFor({ state:'hidden' });
  await store.update(alternate.id, { ...pausedAlternate, active:true });
  await openInvite(alternateInvite);
  await confirm.waitFor();
  await teacherVisible('Ms. Taylor');
  await openInvite(invite);
  await confirm.waitFor();
  await teacherVisible('Ms. Casey');
  await noAttribution(sibling);
  await learner.locator('[data-mobile-profile]').click();
  await learner.locator('[data-profile-switch]').click();
  await learner.locator('[data-sign-in-form]').waitFor();
  await signIn(student);
  await confirm.waitFor();
  assert.match(await invitation.innerText(), /Nour-Student/);
  for (const width of [1440, 390]) {
    await learner.setViewportSize({ width, height:844 });
    assert.ok(await learner.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await invitation.evaluate(card => card.scrollWidth <= card.clientWidth));
  }
  await noAttribution(student);
  await learner.route('**/api/referrals/confirm', route => route.abort());
  await confirm.click();
  const retry = learner.locator('[data-referral-retry]');
  await retry.waitFor();
  await noAttribution(student);
  await learner.unroute('**/api/referrals/confirm');
  const confirmation = learner.waitForResponse(response => response.url().endsWith('/api/referrals/confirm') && response.ok());
  await retry.click();
  await confirmation;
  await learner.getByText('تم ربط حسابك بدعوة المعلّم.').waitFor();
  assert.equal((await store.attribution(Number(student.id))).code, code);
  const { totals } = await store.list(new URLSearchParams());
  assert.equal(totals.studentCount, 1);
  assert.equal(totals.signupCount, 0);
  assert.equal(totals.saleCount, 0);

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
  await openInvite(alternateInvite);
  await teacherVisible('Ms. Casey');
  assert.equal(await confirm.isVisible(), false);
  assert.equal((await store.attribution(Number(student.id))).code, code);
  const review = invitation.getByRole('link', { name:'طلب مراجعة الدعوة' });
  await review.waitFor();
  const reviewUrl = new URL(await review.getAttribute('href'));
  assert.equal(reviewUrl.origin, 'https://wa.me');
  const reviewMessage = reviewUrl.searchParams.get('text');
  assert.ok(reviewMessage);
  for (const privateValue of [code, alternate.code, student.username]) assert.equal(reviewMessage.includes(privateValue), false);
  await skip.click();

  const newBrowser = await browser.newContext({ viewport:{ width:390, height:844 }, reducedMotion:'reduce' });
  const signup = await newBrowser.newPage();
  const signupInvitation = signup.locator('[data-referral-invitation]');
  const validated = signup.waitForResponse(response => response.url().startsWith(`${base}/api/referrals/invitation?`) && response.ok());
  await signup.goto(alternateInvite.href);
  await validated;
  await signup.locator('.visitor-landing [data-flow="register"]').click();
  const registration = signup.locator('[data-register-form]');
  const step = name => registration.locator(`[data-onboarding-step="${name}"]`);
  const next = name => step(name).locator('[data-step-next]').click();
  await next('intro');
  await step(0).locator('[name="username"]').fill('Referral-Signup');
  await next(0);
  await step(1).locator('[name="curriculum"][value="gaza"]').check();
  await next(1);
  await step(2).getByText('العلمي', { exact:true }).click();
  await next(2);
  await step(3).locator('[name="phone"]').fill('0591234659');
  await next(3);
  await step(4).locator('[name="password"]').fill('Student123');
  const registered = signup.waitForResponse(response => response.url().endsWith('/api/auth/register') && response.status() === 201);
  await step(4).locator('[type="submit"]').click();
  const { account:newStudent } = await (await registered).json();
  await signup.locator('[data-registration-continue]').click();
  await signupInvitation.locator('[data-referral-confirm]').waitFor();
  assert.match(await signupInvitation.innerText(), /Referral-Signup.*Ms\. Taylor/s);
  await noAttribution(newStudent);
  const registeredTotals = (await store.list(new URLSearchParams())).totals;
  assert.equal(registeredTotals.signupCount, 0);
  assert.equal(registeredTotals.studentCount, 1);
  await signupInvitation.locator('[data-referral-confirm]').click();
  await signup.getByText('تم ربط حسابك بدعوة المعلّم.').waitFor();
  assert.equal((await store.attribution(Number(newStudent.id))).code, alternate.code);
  const alternateStats = (await store.detail(alternate.id, new URLSearchParams())).teacher;
  assert.equal(alternateStats.signupCount, 1);
  assert.equal(alternateStats.studentCount, 1);
  assert.equal(alternateStats.saleCount, 0);
  await newBrowser.close();

  await details.getByRole('button', { name:'Close' }).click();
  const directorySearch = admin.getByRole('searchbox', { name:'Search teachers' });
  await directorySearch.fill(student.id);
  const teacherSearch = admin.waitForResponse(response => response.url().includes(`search=${student.id}`) && response.ok());
  await directorySearch.press('Enter');
  await teacherSearch;
  await admin.getByRole('button', { name:'View Ms. Casey' }).click();
  const signupLabel = details.getByText('New signups through this link', { exact:true });
  await signupLabel.waitFor();
  assert.equal(await signupLabel.evaluate(term => term.nextElementSibling.textContent), '0');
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
  await details.getByRole('button', {name:'Close'}).click();
  await admin.locator('[data-dashboard-page="students"]').click();
  await admin.locator(`[data-student-id="${student.id}"]:not([data-student-tab])`).click();
  await admin.getByRole('tab',{name:'Subscription'}).click();
  const studentProfile = admin.locator('#student-detail');
  const form = studentProfile.locator('#subscription-form');
  const payment = form.locator('[name="payment"]');
  await form.getByText('Ms. Casey').waitFor();
  assert.equal(await payment.inputValue(),'paid');
  assert.equal(await form.getByLabel('Amount received (ILS)').inputValue(),'100.00');
  for (const width of [1440,390]) {
    await admin.setViewportSize({width,height:900});
    assert.ok(await studentProfile.evaluate(element => element.scrollWidth <= element.clientWidth));
  }
  await form.getByLabel('Selected subjects').check();
  const choices = form.locator('[name="subscriptionSubjects"]');
  await choices.first().check();
  assert.equal(await form.getByLabel('Amount received (ILS)').inputValue(),'15.00');
  await payment.selectOption('free');
  assert.equal(await form.getByLabel('Amount received (ILS)').isVisible(),false);
  await form.getByRole('button',{name:'Activate subscription'}).click();
  await studentProfile.getByText('Complimentary access granted.').waitFor();
  assert.equal(await payment.inputValue(),'access-only');
  await form.getByLabel('Duration').selectOption('year');
  assert.equal(await payment.inputValue(),'paid');
  await form.getByLabel('Amount received (ILS)').fill('12.40');
  await form.getByRole('button',{name:'Save subscription'}).click();
  await studentProfile.getByText(/Teacher commission.*1\.55 added/).waitFor();
  await payment.selectOption('free');
  await form.getByRole('button',{name:'Remove teacher'}).click();
  await studentProfile.locator('[data-confirm-action="remove-referral"]').click();
  await form.getByText('No teacher linked.').waitFor();
  assert.equal(await payment.inputValue(),'free','removing the teacher preserves the unsaved choice');
  await studentProfile.getByRole('button',{name:'Close student profile'}).click();
  await admin.locator('[data-dashboard-page="teachers"]').click();
  await directorySearch.fill('Casey');
  await directorySearch.press('Enter');
  await admin.getByRole('button',{name:'View Ms. Casey'}).click();
  await details.getByRole('button',{name:/Paid sales/}).click();
  assert.match(await details.getByRole('table',{name:'Subscription sales'}).innerText(),/12\.40.*1\.55/s);
  assert.match(await details.innerText(),/Commission owed\s+₪?\s*1\.55/);
  await details.getByRole('button',{name:'Remove teacher'}).click();
  await editor.getByText(/Existing referrals, sales, commissions, and payouts are kept/).waitFor();
  assert.equal(await editor.getByRole('button',{name:'Cancel'}).evaluate(button => button === document.activeElement), true);
  for (const width of [1440,390]) {
    await admin.setViewportSize({width,height:900});
    assert.ok(await editor.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
  }
  await editor.getByRole('button',{name:'Cancel'}).click();
  await details.getByRole('button',{name:'Remove teacher'}).click();
  await editor.getByRole('button',{name:'Remove teacher'}).click();
  await details.getByText('Teacher removed from the active roster.').waitFor();
  await details.getByRole('button',{name:'Close'}).click();
  await admin.getByText('No matching teachers').waitFor();

  await admin.getByRole('button',{name:'Inactive teachers'}).click();
  await admin.getByRole('button',{name:'View Ms. Casey'}).click();
  await details.getByRole('button',{name:/Paid sales/}).click();
  assert.match(await details.getByRole('table',{name:'Subscription sales'}).innerText(),/12\.40.*1\.55/s);
  await details.getByRole('button',{name:'Payouts'}).click();
  assert.match(await details.getByRole('table',{name:'Teacher payouts'}).innerText(),/confirmed-teacher-transfer/);
  assert.equal(await referralLink.inputValue(),invite.href);
  await details.getByRole('button',{name:'Reactivate teacher'}).click();
  await editor.getByRole('button',{name:'Reactivate teacher'}).click();
  await details.getByText('Teacher returned to the active roster.').waitFor();
  await details.getByRole('button',{name:'Close'}).click();
  await admin.getByRole('button',{name:'Active teachers',exact:true}).click();
  await admin.getByRole('button',{name:'View Ms. Casey'}).waitFor();

  console.log('Teacher referral browser flow passed with separate student and owner sessions.');
} finally {
  await browser?.close();
  await app?.close();
  await rm(directory, { recursive:true, force:true });
}
