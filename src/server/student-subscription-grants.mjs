import { agentOwnerGuard } from './payment-agent-keys.mjs';
import { createHash } from 'node:crypto';
import { readSubscriptionPeriods } from '../domain/subscription-periods.js';
import { readSubscriptionSubjects } from '../domain/subscription-access.js';
import { COURSE_SUBJECTS } from '../data/course.js';
import { superPriceIls } from '../domain/super-prices.js';
import { referralError, referralId } from './teacher-referral-store.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const subjectIds = new Set(COURSE_SUBJECTS.map(subject => subject.id));
const durations = new Set(['keep','year','month','week','permanent','custom']);
const maximumAmountMinor = 100_000_000;
const digest = value => createHash('sha256').update(value).digest('hex');
const validOwner = `EXISTS (SELECT 1 FROM accounts owner JOIN sessions s ON s.account_id=owner.id
  WHERE owner.id=? AND owner.staff_role='owner' AND owner.access_disabled=0
    AND owner.account_type!='banned' AND s.token_hash=? AND s.expires_at>?)`;

export function initializeLocalStudentSubscriptionSchema(database) {
  const fields = new Set(database.prepare('PRAGMA table_info(accounts)').all().map(column => column.name));
  for (const [name, definition] of Object.entries({
    admin_version:'INTEGER NOT NULL DEFAULT 0', access_disabled:'INTEGER NOT NULL DEFAULT 0',
    subscription_expires_at:'TEXT', subscription_subjects:'TEXT',
  })) {
    if (!fields.has(name)) database.exec(`ALTER TABLE accounts ADD COLUMN ${name} ${definition}`);
  }
  database.exec(`CREATE TABLE IF NOT EXISTS admin_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER NOT NULL, student_id INTEGER NOT NULL,
    action TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL
  )`);
}

function normalizeGrant(body) {
  const {requestId, version, duration, expiresAt, payment, amountMinor:customPrice} = body;
  if (typeof requestId !== 'string' || !uuid.test(requestId) || !Number.isSafeInteger(version) || version < 0
    || !durations.has(duration) || !['paid','free','access-only'].includes(payment)) {
    throw referralError(422, 'Check the subscription duration and payment details.');
  }
  const requested = body.subscriptionSubjects;
  if (requested !== null && (!Array.isArray(requested) || !requested.length || requested.length > subjectIds.size
    || requested.some(id => !subjectIds.has(id)))) {
    throw referralError(422, 'Select at least one valid subject.');
  }
  const subjects = requested === null ? null : [...new Set(requested)].sort();
  const amountMinor = payment === 'paid' ? customPrice ?? superPriceIls(subjects) * 100 : 0;
  if (!Number.isSafeInteger(amountMinor) || amountMinor < (payment === 'paid' ? 1 : 0) || amountMinor > maximumAmountMinor
    || payment !== 'paid' && customPrice != null && customPrice !== 0) {
    throw referralError(422, 'Enter a valid payment amount in ILS.');
  }
  const teacherId = body.teacherId === null ? null : referralId(body.teacherId);
  const teacherRateBps = payment === 'paid' && teacherId !== null ? body.teacherRateBps : null;
  if (payment === 'paid' && teacherId !== null
    && (!Number.isSafeInteger(teacherRateBps) || teacherRateBps < 0 || teacherRateBps > 10000)) {
    throw referralError(422, 'Refresh the student profile to review the teacher commission.');
  }
  const date = duration === 'custom' ? new Date(typeof expiresAt === 'string' ? expiresAt : '') : null;
  if (date && !Number.isFinite(date.getTime())) throw referralError(422, 'Choose an expiry date.');
  return {requestId,version,duration,expiresAt:date?.toISOString() ?? null,subjects,payment,amountMinor,teacherId,teacherRateBps};
}

function endDate(grant, now) {
  if (grant.duration === 'permanent' || grant.duration === 'keep') return null;
  if (grant.duration === 'custom') {
    if (grant.expiresAt <= now) throw referralError(422, 'Choose an expiry date in the future.');
    return grant.expiresAt;
  }
  const end = new Date(now);
  if (grant.duration === 'week') end.setUTCDate(end.getUTCDate() + 7);
  else {
    const day = end.getUTCDate();
    end.setUTCDate(1);
    end.setUTCMonth(end.getUTCMonth() + (grant.duration === 'year' ? 12 : 1));
    const lastDay = new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth() + 1,0)).getUTCDate();
    end.setUTCDate(Math.min(day,lastDay));
  }
  return end.toISOString();
}

export function grantScope(account, grant, time, requestedScope) {
  const {duration,payment,subjects} = grant;
  const requestedEnd = endDate(grant,time);
  if (!account || payment === 'access-only' && duration !== 'keep') {
    return {expiry:requestedEnd,mergedScope:requestedScope};
  }
  const previousSubjects = readSubscriptionSubjects(account.subscription_subjects);
  const previous = account.account_type === 'subscribed'
    ? readSubscriptionPeriods(account.subscription_subjects) || Object.fromEntries(
      (previousSubjects ?? ['*']).map(subject => [subject,account.subscription_expires_at])) : {};
  const periods = payment === 'access-only' ? {} : {...previous};
  const purchased = subjects ?? [...Object.keys(previous).filter(subject => subject !== '*'),'*'];
  for (const subject of purchased) {
    const applicable = [previous[subject],previous['*']].filter(value => value !== undefined);
    if (duration === 'keep') {
      periods[subject] = applicable.includes(null) ? null : applicable.sort().at(-1) ?? account.subscription_expires_at;
    } else if (applicable.includes(null) || duration === 'permanent') {
      periods[subject] = null;
    } else {
      const base = [time,...applicable].sort().at(-1);
      periods[subject] = duration === 'custom' ? [requestedEnd,base].sort().at(-1) : endDate(grant,base);
    }
  }
  const ends = Object.values(periods);
  const expiry = ends.includes(null) ? null : ends.sort().at(-1);
  // Keep existing single-expiry records readable by earlier Worker versions.
  const mergedScope = ends.every(end => end === expiry)
    ? Object.hasOwn(periods,'*') ? null : JSON.stringify(Object.keys(periods).sort())
    : JSON.stringify({version:1,periods});
  return {expiry,mergedScope};
}

export function createStudentSubscriptionStore(database, { now = () => new Date().toISOString(), mirrorScope = false } = {}) {
  const query = (sql, ...args) => database.prepare(sql).bind(...args);
  const auth = (ownerId, token, time) => [ownerId,digest(String(token || '')),time];

  async function info(id) {
    const row = await query(`SELECT a.id,(SELECT enabled FROM offline_exceptions WHERE student_id=a.id) AS offlineException,t.id AS teacherId,t.name,t.rate_bps AS rateBps
      FROM accounts a LEFT JOIN teacher_referrals r ON r.student_id=a.id
      LEFT JOIN teacher_referral_removals removed ON removed.student_id=a.id
      LEFT JOIN referral_teachers t ON t.id=r.teacher_id AND removed.student_id IS NULL
      WHERE a.id=? AND a.staff_role IS NULL`, id).first();
    if (!row) throw referralError(404, 'Student not found.');
    const [lastGrant,lastManualPayment] = await Promise.all([
      query(`SELECT payment,amount_minor AS amountMinor,recorded_at AS recordedAt
        FROM student_subscription_grants WHERE student_id=? ORDER BY student_version DESC LIMIT 1`, id).first(),
      query(`SELECT amount_minor AS amountMinor,recorded_at AS recordedAt,payment_reference AS reference
        FROM teacher_referral_sales WHERE student_id=? AND payment_reference NOT GLOB 'grant:*' ORDER BY id DESC LIMIT 1`,id).first(),
    ]);
    return {offlineReconnectExempt:row.offlineException === 1,teacher:row.teacherId == null ? null : {id:row.teacherId,name:row.name,rateBps:row.rateBps},
      lastGrant:lastGrant || null,lastManualPayment:lastManualPayment || null};
  }

  async function removeReferral(id, ownerId, token, body) {
    const teacherId = referralId(body.teacherId);
    const time = now();
    const removed = await query(`INSERT INTO teacher_referral_removals (student_id,teacher_id,removed_at,removed_by)
      SELECT r.student_id,r.teacher_id,?,? FROM teacher_referrals r
      JOIN accounts a ON a.id=r.student_id AND a.staff_role IS NULL
      WHERE r.student_id=? AND r.teacher_id=? AND ${validOwner}
      ON CONFLICT(student_id) DO NOTHING RETURNING teacher_id`, time,ownerId,id,teacherId,...auth(ownerId,token,time)).first();
    if (!removed) {
      const prior = await query('SELECT teacher_id FROM teacher_referral_removals WHERE student_id=?',id).first();
      if (prior?.teacher_id !== teacherId) throw referralError(409, 'The referral changed. Refresh the student profile.');
    }
    return info(id);
  }

  async function grant(id, ownerId, token, body, settlement = null) {
    const data = normalizeGrant(body);
    const fingerprint = digest(JSON.stringify(data));
    const {requestId,version,duration,subjects,payment,amountMinor,teacherId,teacherRateBps} = data;
    const plan = subjects === null ? 'All subjects' : `${subjects.length} selected ${subjects.length === 1 ? 'subject' : 'subjects'}`;
    const scope = subjects === null ? null : JSON.stringify(subjects);
    const reference = `grant:${requestId}`;
    const findReceipt = () => query(`SELECT g.student_id AS studentId,g.actor_id AS actorId,g.fingerprint,
      g.payment,g.amount_minor AS amountMinor,g.teacher_id AS teacherId,
      COALESCE(s.commission_minor,0) AS commissionMinor,s.id AS saleId
      FROM student_subscription_grants g LEFT JOIN teacher_referral_sales s ON s.payment_reference=?
      WHERE g.request_id=?`,reference,requestId).first();
    const receipt = async () => {
      const row = await findReceipt();
      if (!row) return null;
      if (row.studentId !== id || row.actorId !== ownerId || row.fingerprint !== fingerprint) {
        throw referralError(409, 'This grant request is already linked to another change.');
      }
      return {status:'saved', payment:row.payment, amountMinor:row.amountMinor, teacherId:row.teacherId,
        commissionMinor:row.commissionMinor, saleId:row.saleId};
    };
    const previous = await receipt();
    if (previous) return previous;
    const time = now();
    const account = await query('SELECT account_type,subscription_expires_at,subscription_subjects FROM accounts WHERE id=? AND admin_version=?',id,version).first();
    const {expiry,mergedScope} = grantScope(account,data,time,scope);
    const keep = Number(duration === 'keep');
    const ownerGuard = settlement?.agent ? agentOwnerGuard : validOwner;
    const ownerArgs = settlement?.agent ? [ownerId,settlement.agent.id] : auth(ownerId,token,time);
    await database.batch([
      query(`INSERT INTO student_subscription_grants
        (request_id,student_id,student_version,actor_id,fingerprint,teacher_id,payment,amount_minor,plan,subjects,expires_at,recorded_at)
        SELECT ?,a.id,a.admin_version,?,?,?,?,?,?,?,?,?
        FROM accounts a LEFT JOIN teacher_referrals r ON r.student_id=a.id
        LEFT JOIN teacher_referral_removals removed ON removed.student_id=a.id
        WHERE a.id=? AND a.admin_version=? AND a.staff_role IS NULL
          AND (?=0 OR a.account_type='subscribed')
          AND (CASE WHEN removed.student_id IS NULL THEN r.teacher_id END) IS ?
          AND (? IS NULL OR ?=(SELECT t.rate_bps FROM referral_teachers t WHERE t.id=r.teacher_id))
          AND ${ownerGuard} AND (${settlement?.guard.sql || '1'})
        ON CONFLICT(request_id) DO NOTHING`,
        requestId,ownerId,fingerprint,teacherId,payment,amountMinor,plan,scope,expiry,time,
        id,version,keep,teacherId,teacherRateBps,teacherRateBps,...ownerArgs,...(settlement?.guard.args || [])),
      query(`UPDATE accounts SET account_type='subscribed',
          subscription_expires_at=(SELECT expires_at FROM student_subscription_grants WHERE request_id=?),
          subscription_subjects=?,admin_version=admin_version+1
        WHERE id=? AND admin_version=? AND EXISTS (SELECT 1 FROM student_subscription_grants
          WHERE request_id=? AND student_id=? AND student_version=? AND actor_id=? AND fingerprint=?)
        AND ${ownerGuard} RETURNING id`,requestId,mergedScope,id,version,requestId,id,version,ownerId,fingerprint,...ownerArgs),
      // The isolated server keeps the per-student progress tables in the same
      // database. The deployed Worker mirrors the scope on its next DO request.
      ...(mirrorScope ? [query(`INSERT INTO account_subscription_scopes(account_id,subjects)
        SELECT student_id,? FROM student_subscription_grants WHERE request_id=? AND changes()=1
        ON CONFLICT(account_id) DO UPDATE SET subjects=excluded.subjects`,mergedScope,requestId)] : []),
      query(`INSERT INTO admin_audit(actor_id,student_id,action,details,created_at)
        SELECT actor_id,student_id,'grant',json_object('expiresAt',expires_at,'subscriptionSubjects',json(subjects),
          'payment',payment,'amountMinor',amount_minor,'teacherId',teacher_id,'requestId',request_id),recorded_at
        FROM student_subscription_grants WHERE request_id=? AND changes()=1`,requestId),
      query(`INSERT INTO teacher_referral_sales
        (student_id,teacher_id,plan,amount_minor,rate_bps,commission_minor,payment_reference,recorded_at,recorded_by)
        SELECT g.student_id,g.teacher_id,g.plan,g.amount_minor,t.rate_bps,
          CAST((g.amount_minor*t.rate_bps+5000)/10000 AS INTEGER),?,g.recorded_at,g.actor_id
        FROM student_subscription_grants g JOIN referral_teachers t ON t.id=g.teacher_id
        WHERE g.request_id=? AND g.payment='paid' AND changes()=1`,reference,requestId),
      ...(settlement?.statements || []),
    ]);
    const saved = await receipt();
    if (saved) return saved;
    await info(id);
    throw referralError(409, 'The student, referral, commission rate, or owner session changed. Refresh the student profile.');
  }
  async function setOfflineException(id, ownerId, token, body) {
    if (typeof body.enabled !== 'boolean' || !Number.isSafeInteger(body.version)) throw referralError(422,'Choose an offline setting and refresh the student profile.');
    const result = await query(`INSERT INTO offline_exceptions(student_id,enabled)
      SELECT id,? FROM accounts WHERE id=? AND staff_role IS NULL AND admin_version=? AND ${validOwner}
      ON CONFLICT(student_id) DO UPDATE SET enabled=excluded.enabled RETURNING enabled`,
      Number(body.enabled),id,body.version,...auth(ownerId,token,now())).first();
    if (!result) throw referralError(409,'Refresh this student profile before changing offline access.');
    return {offlineReconnectExempt:result.enabled === 1};
  }
  return {info,removeReferral,grant,setOfflineException};
}
