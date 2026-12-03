import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { provisionOwner } from '../scripts/owner-account.mjs';
import { createAppServer } from '../src/server/app-server.mjs';
import { readRuntimeConfig } from '../src/server/runtime-config.mjs';

test('teacher attribution, sale receipts and payouts survive retries, conflicts, and restart', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'khutwa-teacher-referrals-'));
  const databasePath = path.join(directory, 'accounts.sqlite');
  const root = path.resolve('.');
  const config = readRuntimeConfig({ PORT:'0', LISTEN_HOST:'127.0.0.1', LIVE_RELOAD:'0', ACCOUNTS_DATABASE_PATH:databasePath }, { root });
  let app = await createAppServer({ root, config, logger:() => {} });
  t.after(async () => { await app.close(); await rm(directory, { recursive:true, force:true }); });
  let base = `http://127.0.0.1:${await app.listen()}`;
  await provisionOwner({ databasePath, username:'referral-owner', password:'Owner1234' });
  const owner = await app.accountStore.authenticate('referral-owner', 'Owner1234');
  const addStudent = async username => (await app.accountStore.createAccount({ username, password:'Student123',
    curriculum:'gaza', path:'scientific' })).account;
  const student = await addStudent('referral-student');
  const secondStudent = await addStudent('second-student');
  const session = account => `tawjihi_session=${app.accountStore.createSession(account.id).token}`;
  const ownerCookie = session(owner), studentCookie = session(student), secondCookie = session(secondStudent);
  const teachers = '/api/owner/teachers', claims = '/api/referrals/claim';
  async function request(cookie, route, { method = 'GET', data, origin, status = 200 } = {}) {
    const response = await fetch(base + route, { method, headers:{ ...(cookie ? { Cookie:cookie } : {}),
      ...(origin ? { Origin:origin } : {}), ...(data ? { 'Content-Type':'application/json' } : {}) },
      ...(data ? { body:JSON.stringify(data) } : {}) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return result;
  }
  const get = (route, status) => request(ownerCookie, route, { status });
  const post = (route, data, status) => request(ownerCookie, route, { method:'POST', data, status });

  await request(null, teachers, { status:401 });
  await request(studentCookie, teachers, { status:403 });
  await request(ownerCookie, claims, { status:403 });
  const firstForm = { name:'Ms. Casey', contactNumber:'٠٥٩ ٩١٢ ٣٤٥٦', rateBps:1250, requestId:crypto.randomUUID() };
  await request(ownerCookie, teachers, { method:'POST', data:firstForm, origin:'https://other.test', status:403 });
  await request(studentCookie, teachers, { method:'POST', data:firstForm, status:403 });
  const [{ teacher }, { teacher:duplicate }] = await Promise.all([post(teachers, firstForm), post(teachers, firstForm)]);
  assert.equal(teacher.id, duplicate.id);
  assert.match(teacher.code, /^[a-f0-9]{32}$/);
  const { teacher:other } = await post(teachers, { name:'Mr. Gray', rateBps:2500, requestId:crypto.randomUUID() });
  assert.notEqual(teacher.code, other.code);
  assert.equal(teacher.contactNumber, '+970599123456');
  assert.equal(other.contactNumber, null);
  const contactRoute = `${teachers}/${other.id}`;
  const changeContact = (data,status) => request(ownerCookie, contactRoute, { method:'PATCH',data,status });
  await changeContact({...other,contactNumber:'javascript:123'},422);
  const contactEdit = {...other,contactNumber:'+1 (415) 555-0123'};
  await request(studentCookie,contactRoute,{method:'PATCH',data:contactEdit,status:403});
  const updated = await changeContact(contactEdit);
  assert.equal(updated.teacher.contactNumber,'+14155550123');
  assert.equal(updated.teacher.code,other.code);
  assert.deepEqual(await changeContact(contactEdit),updated);
  await changeContact({...contactEdit,contactNumber:''},409);
  assert.equal((await changeContact({...updated.teacher,contactNumber:''})).teacher.contactNumber,null);
  const invitation = code => `/api/referrals/invitation?code=${code}`;
  assert.deepEqual(await request(null, invitation(teacher.code)), { teacherName:teacher.name });
  assert.equal((await request(null, invitation('a'.repeat(32)), { status:404 })).status, 'unavailable');
  assert.equal((await request(null, invitation('invalid'), { status:404 })).status, 'unavailable');
  const teacherRoute = `${teachers}/${teacher.id}`;
  const expectAttribution = { status:'attributed', code:teacher.code, teacherName:teacher.name };
  const confirm = (cookie, accountId, code, status) => request(cookie, '/api/referrals/confirm', { method:'POST', data:{ accountId, code }, status });
  const legacyClaim = status => request(studentCookie, claims, {
    method:'POST', data:{ accountId:student.id, code:teacher.code }, status,
  });
  assert.equal((await legacyClaim(404)).status, 'inactive');
  assert.deepEqual(await request(studentCookie, claims), { status:'unattributed' });
  await confirm(null, student.id, teacher.code, 401);
  await confirm(ownerCookie, owner.id, teacher.code, 403);
  await request(studentCookie, '/api/referrals/confirm', { method:'POST', data:{ accountId:student.id, code:teacher.code },
    origin:'https://other.test', status:403 });
  await request(studentCookie, `${claims}?accountId=${secondStudent.id}`, { status:409 });
  await confirm(studentCookie, secondStudent.id, teacher.code, 409);
  assert.deepEqual(await confirm(studentCookie, student.id, teacher.code), expectAttribution);
  assert.deepEqual(await confirm(studentCookie, student.id, other.code), expectAttribution);
  assert.deepEqual(await legacyClaim(200), expectAttribution);
  const update = (data, status) => request(ownerCookie, teacherRoute, { method:'PATCH', data, status });

  const receipt = { studentId:student.id, plan:'All subjects', amountMinor:10004, paymentReference:'payment-001' };
  await post(`${teacherRoute}/sales`, { ...receipt, studentId:secondStudent.id }, 404);
  const [{ sale }, { sale:retry }] = await Promise.all([post(`${teacherRoute}/sales`, receipt), post(`${teacherRoute}/sales`, receipt)]);
  assert.equal(sale.id, retry.id);
  assert.equal(sale.rateBps, 1250);
  assert.equal(sale.commissionMinor, 1251);
  await post(`${teacherRoute}/sales`, { ...receipt, amountMinor:10005 }, 409);

  const deactivated = { name:teacher.name, rateBps:2000, active:false, version:teacher.version };
  await request(null, teacherRoute, { method:'PATCH', data:deactivated, status:401 });
  await request(studentCookie, teacherRoute, { method:'PATCH', data:deactivated, status:403 });
  await request(ownerCookie, teacherRoute, { method:'PATCH', data:deactivated, origin:'https://other.test', status:403 });
  const removal = await update(deactivated);
  assert.equal(removal.teacher.active, false);
  assert.equal(removal.teacher.contactNumber,teacher.contactNumber);
  assert.deepEqual(await update(deactivated), removal);
  assert.deepEqual(await post(teachers, firstForm), removal);
  await update({ ...deactivated, rateBps:1 }, 409);
  assert.equal((await request(null, invitation(teacher.code), { status:404 })).status, 'unavailable');
  assert.equal((await confirm(secondCookie, secondStudent.id, teacher.code, 404)).status, 'unavailable');
  assert.deepEqual(await confirm(studentCookie, student.id, teacher.code), expectAttribution);
  const originalBalance = await get(teacherRoute);
  const { sale:later } = await post(`${teacherRoute}/sales`, { ...receipt, plan:'One subject', amountMinor:1500, paymentReference:'Grant:manual-second' });
  assert.equal(later.commissionMinor, 300);
  const stalePayout = { throughSaleId:originalBalance.payoutThroughSaleId, amountMinor:1251, reference:'receipt-stale' };
  await post(`${teacherRoute}/payouts`, stalePayout, 409);
  const reviewedPayout = { ...stalePayout, reviewedBalance:true, reference:'receipt-reviewed' };
  await request(studentCookie, `${teacherRoute}/payouts`, { method:'POST', data:reviewedPayout, status:403 });
  await request(ownerCookie, `${teacherRoute}/payouts`, { method:'POST', data:reviewedPayout, origin:'https://other.test', status:403 });
  await post(`${teacherRoute}/payouts`, { ...reviewedPayout, amountMinor:1551 }, 409);
  const payoutResults = await Promise.all([
    post(`${teacherRoute}/payouts`, reviewedPayout), post(`${teacherRoute}/payouts`, reviewedPayout),
    post(`${teacherRoute}/payouts`, { ...reviewedPayout, reference:'different-receipt' }, 409),
  ]);
  assert.deepEqual(payoutResults[0], payoutResults[1]);
  const remaining = await get(teacherRoute);
  assert.equal(remaining.teacher.owedMinor, 300);
  assert.equal(remaining.teacher.earnedMinor, 1551);
  assert.equal(remaining.teacher.platformMinor, 9953);
  assert.equal(remaining.sales.find(entry => entry.id === later.id).payoutId, null);
  await post(`${teacherRoute}/payouts`, { throughSaleId:later.id, amountMinor:300, reference:'receipt-001' });
  assert.deepEqual(await post(`${teacherRoute}/payouts`, reviewedPayout), payoutResults[0]);

  await app.close();
  app = await createAppServer({ root, config, logger:() => {} });
  base = `http://127.0.0.1:${await app.listen()}`;
  assert.deepEqual(await request(studentCookie, claims), expectAttribution);
  const detail = await get(`${teacherRoute}?studentSearch=${student.id}`);
  assert.equal(detail.teacher.active, false);
  assert.equal(detail.teacher.studentCount, 1);
  assert.equal(detail.teacher.owedMinor, 0);
  assert.equal(detail.teacher.paidMinor, 1551);
  assert.equal(detail.teacher.earnedMinor, 1551);
  assert.equal(detail.teacher.platformMinor, 9953);
  assert.equal(detail.payouts.length, 2);
  assert.equal(detail.students[0].username, 'referral-student');
  assert.ok(detail.sales.every(entry => detail.payouts.some(payout => payout.id === entry.payoutId && payout.throughSaleId === entry.id)));
  const { teachers:found, totals } = await get(`${teachers}?search=gray`);
  assert.deepEqual(found.map(entry => entry.id), [other.id]);
  for (const search of [student.id, teacher.code, `https://khutwaa.pages.dev/?ref=${teacher.code}`]) {
    assert.deepEqual((await get(`${teachers}?search=${encodeURIComponent(search)}`)).teachers.map(entry => entry.id), [teacher.id]);
  }
  assert.deepEqual(totals, { teacherCount:2, studentCount:1, signupCount:0, saleCount:2, grossMinor:11504,
    owedMinor:0, paidMinor:1551, earnedMinor:1551, platformMinor:9953 });

  const profile = `/api/owner/students/${student.id}`;
  const subscription = `${profile}/subscription`;
  const initial = await get(profile);
  assert.deepEqual(initial.subscriptionBilling.teacher, {id:teacher.id,name:teacher.name,rateBps:2000});
  assert.equal(initial.subscriptionBilling.lastManualPayment.reference,'Grant:manual-second');
  const grant = {action:'grant',version:initial.version,duration:'year',subscriptionSubjects:null,teacherId:teacher.id,teacherRateBps:2000};
  const complimentary = {...grant,payment:'free',requestId:crypto.randomUUID()};
  await request(studentCookie,subscription,{method:'POST',data:complimentary,status:403});
  await request(ownerCookie,subscription,{method:'POST',data:complimentary,origin:'https://other.test',status:403});
  const free = await post(subscription,complimentary);
  assert.equal(free.amountMinor,0);
  assert.equal(free.saleId,null);
  assert.equal((await get(teacherRoute)).teacher.owedMinor,0);
  assert.equal((await get(profile)).subscriptionType,'subscribed');
  const discount = {...grant,version:initial.version + 1,payment:'paid',amountMinor:5505,requestId:crypto.randomUUID()};
  const stale = {...discount,teacherId:other.id,requestId:crypto.randomUUID()};
  await post(subscription,stale,409);
  await post(subscription,{...discount,teacherRateBps:1250,requestId:crypto.randomUUID()},409);
  assert.equal((await get(profile)).version,discount.version);
  const [paid,replayed] = await Promise.all([post(subscription,discount),post(subscription,discount)]);
  assert.deepEqual(paid,replayed);
  assert.equal(paid.commissionMinor,1101);
  assert.equal((await get(teacherRoute)).teacher.owedMinor,1101);
  await post(subscription,{...discount,amountMinor:6000},409);
  await post(subscription,{...discount,requestId:crypto.randomUUID()},409);
  const current = await get(profile);
  assert.equal(current.subscriptionBilling.lastGrant.amountMinor,5505);
  const edit = await post(subscription,{...grant,version:current.version,duration:'keep',payment:'access-only',
    subscriptionSubjects:['ict'],requestId:crypto.randomUUID()});
  assert.equal(edit.saleId,null);
  assert.equal((await get(profile)).subscriptionExpiresAt,current.subscriptionExpiresAt);
  assert.deepEqual((await request(studentCookie,'/api/auth/session')).account.subscriptionSubjects,['ict']);
  assert.equal(app.accountStore.progress.readResources(Number(student.id),{subjectId:'ict'}).unlimited,true);
  assert.equal(app.accountStore.progress.readResources(Number(student.id),{subjectId:'physics'}).unlimited,false);
  const detach = {action:'remove-referral',teacherId:teacher.id};
  assert.equal((await post(subscription,detach)).teacher,null);
  assert.equal((await post(subscription,detach)).teacher,null);
  assert.equal((await confirm(studentCookie,student.id,other.code,409)).status, 'removed');
  await post(`${teacherRoute}/sales`,{...receipt,paymentReference:'post-removal'},404);
  const detached = await get(teacherRoute);
  assert.equal(detached.teacher.studentCount,0);
  assert.equal(detached.teacher.owedMinor,1101);
  assert.equal(detached.teacher.paidMinor,1551);
  const noReferral = await post(subscription,{...grant,version:current.version + 1,teacherId:null,
    payment:'paid',requestId:crypto.randomUUID()});
  assert.equal(noReferral.amountMinor,10000);
  assert.equal(noReferral.saleId,null);

  const register = (username, phone, code) => request(null, '/api/auth/register', {
    method:'POST', status:201, data:{ username, phone, password:'Student123', curriculum:'gaza', path:'scientific', referralCode:code },
  });
  const { account:fromLink } = await register('invited-student', '0598123456', other.code);
  const { account:inactiveLink } = await register('inactive-invitation', '0598123457', teacher.code);
  const invitedCookie = session(fromLink);
  assert.deepEqual(await request(invitedCookie, claims), { status:'unattributed' });
  const race = await Promise.all([
    confirm(invitedCookie, fromLink.id, other.code),
    confirm(invitedCookie, fromLink.id, other.code),
  ]);
  assert.deepEqual(race, Array(2).fill({ status:'attributed', code:other.code, teacherName:other.name }));
  const db = new DatabaseSync(databasePath);
  try {
    const sources = db.prepare('SELECT student_id,teacher_id FROM referral_registration_sources ORDER BY student_id').all()
      .map(row => [row.student_id, row.teacher_id]);
    assert.deepEqual(sources, [[Number(fromLink.id), other.id]]);
    assert.deepEqual(await request(session(inactiveLink), claims), { status:'unattributed' });
    db.prepare('DELETE FROM accounts WHERE id=?').run(Number(student.id));
  }
  finally { db.close(); }
  const afterDeletion = await get(teacherRoute);
  assert.ok(afterDeletion.students.every(entry => entry.id !== Number(student.id)));
  assert.equal(afterDeletion.sales[0].username, null);
  assert.equal(afterDeletion.teacher.paidMinor, 1551);
  assert.equal(afterDeletion.sales.length, 3);

  const { teacher:restored } = await update({ name:afterDeletion.teacher.name, rateBps:afterDeletion.teacher.rateBps,
    active:true, version:afterDeletion.teacher.version });
  assert.equal(restored.id, teacher.id);
  assert.equal(restored.code, teacher.code);
  assert.equal(restored.active, true);
  await update(deactivated, 409);
  assert.deepEqual(await confirm(session(inactiveLink), inactiveLink.id, restored.code), expectAttribution);
  const concurrent = await Promise.all([
    confirm(secondCookie, secondStudent.id, other.code),
    confirm(secondCookie, secondStudent.id, restored.code),
  ]);
  assert.deepEqual(concurrent[0], concurrent[1]);
  assert.deepEqual(await request(secondCookie, claims), concurrent[0]);
  const restoredDetail = await get(teacherRoute);
  assert.deepEqual(restoredDetail.sales, afterDeletion.sales);
  assert.deepEqual(restoredDetail.payouts, afterDeletion.payouts);
});
