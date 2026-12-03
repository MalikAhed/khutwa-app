import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { sqliteBrowserDatabase } from '../src/server/browser-policy-store.mjs';
import { TEACHER_REFERRAL_SCHEMA } from '../src/server/teacher-referral-schema.mjs';
import { createTeacherReferralStore } from '../src/server/teacher-referral-store.mjs';

test('closed Palestine month reserves immutable unpaid ranges and carries later receipts forward', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(TEACHER_REFERRAL_SCHEMA);
  db.exec(`INSERT INTO referral_teachers VALUES(1,'code','request','Ms M',2000,0,1,'2026-01-01');
    INSERT INTO teacher_referrals VALUES(11,1,'2026-01-01');`);
  let clock = '2026-07-31T20:59:59.999Z';
  const store = createTeacherReferralStore(sqliteBrowserDatabase(db),{now:() => clock});
  const sale = (ref,at) => db.prepare(`INSERT INTO teacher_referral_sales
    (student_id,teacher_id,plan,amount_minor,rate_bps,commission_minor,payment_reference,recorded_at,recorded_by)
    VALUES(11,1,'term',1000,2000,200,?,?,1)`).run(ref,at);
  sale('previous','2026-06-02T23:00:00.000Z');
  await store.recordPayout(1,1,{throughSaleId:1,amountMinor:200,reference:'past'});
  sale('in month',clock);
  await assert.rejects(store.statements('2026-07',1),{status:422});
  clock = '2026-07-31T21:00:00.000Z';
  sale('next month',clock);
  assert.equal((await store.statements('2026-07')).prepared,false);
  const july = await store.statements('2026-07',1);
  assert.equal(july.prepared,true);
  assert.deepEqual(july.lines.map(row => row.paymentReference),['in month']);
  assert.equal(july.statements[0].teacherName,'Ms M');
  sale('late receipt', '2026-07-30T20:00:00.000Z');
  db.exec("UPDATE referral_teachers SET name='New name'");
  assert.deepEqual(await store.statements('2026-07',1),july);
  clock = '2026-09-02T01:00:00.000Z';
  const august = await store.statements('2026-08',1);
  assert.deepEqual(august.lines.map(row => row.paymentReference),['next month','late receipt']);
  const payment = (row,month,reference) => store.recordPayout(1,1,{throughSaleId:row.throughSaleId,
    amountMinor:row.amountMinor,reference,month,reviewedBalance:true});
  const j = july.statements[0], a = august.statements[0];
  await assert.rejects(payment(a,'2026-08','second'),{status:409});
  await assert.rejects(payment(j,undefined,'ad hoc'),{status:409});
  await payment(j,'2026-07','first');
  await payment(j,'2026-07','first');
  await payment(a,'2026-08','second');
  await assert.rejects(payment(a,'2026-07','second'),{status:409});
  assert.equal((await store.statements('2026-08')).statements[0].reference,'second');
  assert.equal((await store.statements('2026-07')).statements[0].status,'paid');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM teacher_referral_payouts').get().n,3);
  await assert.rejects(store.statements('2026-05',1),{status:409});
});
