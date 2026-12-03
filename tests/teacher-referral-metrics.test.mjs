import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { sqliteBrowserDatabase } from '../src/server/browser-policy-store.mjs';
import { TEACHER_REFERRAL_SCHEMA } from '../src/server/teacher-referral-schema.mjs';
import { createTeacherReferralStore } from '../src/server/teacher-referral-store.mjs';

test('referral totals distinguish confirmed signup sources, linked accounts, and paid receipts', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE accounts (id INTEGER PRIMARY KEY, staff_role TEXT, account_type TEXT, access_disabled INTEGER DEFAULT 0);
    CREATE TABLE sessions (account_id INTEGER, token_hash TEXT, expires_at TEXT);
    INSERT INTO accounts (id, account_type) VALUES (1,'free'),(2,'free'),(3,'free'),(4,'free'),(5,'free');
    ${TEACHER_REFERRAL_SCHEMA}`);
  const store = createTeacherReferralStore(sqliteBrowserDatabase(db), {now:() => '2026-12-03T00:00:00.000Z'});
  const addSession = db.prepare('INSERT INTO sessions VALUES (?,?,?)');
  const tokens = new Map();
  for (const student of [1, 2, 3, 4]) {
    const token = crypto.randomUUID();
    tokens.set(student, token);
    addSession.run(student, createHash('sha256').update(token).digest('hex'), '2026-12-04T00:00:00.000Z');
  }
  const confirm = (student, teacher) => store.confirm(student, teacher.code, tokens.get(student));
  const create = async name => (await store.create({name, rateBps:1000, requestId:crypto.randomUUID()})).teacher;
  const source = await create('Registration teacher');
  const other = await create('Different teacher');
  const recordSignup = db.prepare('INSERT INTO referral_registration_sources (student_id, teacher_id) VALUES (?,?)');
  for (const student of [2, 3, 4, 5]) recordSignup.run(student, source.id);

  await confirm(1, source); // Legacy account with unknown signup origin.
  await confirm(2, source);
  await confirm(2, source); // Confirmation replay.
  await confirm(3, other); // Confirmation for a different teacher.
  await confirm(4, source);
  db.prepare(`INSERT INTO teacher_referral_removals (student_id, teacher_id, removed_at, removed_by)
    VALUES (4, ?, '2026-12-03', 100)`).run(source.id);
  // Student 5 created an account with the link and has yet to confirm it.
  db.prepare(`INSERT INTO teacher_referral_sales
    (student_id, teacher_id, plan, amount_minor, rate_bps, commission_minor, payment_reference, recorded_at, recorded_by)
    VALUES (4, ?, 'All subjects', 10000, 1000, 1000, 'payment', '2026-12-03', 100)`).run(source.id);

  const {teachers, totals} = await store.list(new URLSearchParams());
  const byId = Object.fromEntries(teachers.map(teacher => [teacher.id, teacher]));
  assert.equal(byId[source.id].studentCount, 2);
  assert.equal(byId[source.id].signupCount, 1);
  assert.equal(byId[source.id].saleCount, 1);
  assert.equal(byId[other.id].studentCount, 1);
  assert.equal(byId[other.id].signupCount, 0);
  assert.equal(byId[other.id].saleCount, 0);
  assert.equal(totals.studentCount, 3);
  assert.equal(totals.signupCount, 1);
  assert.equal(totals.saleCount, 1);
});
