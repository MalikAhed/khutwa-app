import { agentAction,agentOwnerGuard } from './payment-agent-keys.mjs';
import { normalizePhone, validateAccountField } from '../domain/account.js';
import { createStatementStore } from './teacher-statements.mjs';
import { createHash } from 'node:crypto';

const PAGE_SIZE = 30;
const MAX_SALE_MINOR = 100_000_000;
const CODE = /^[a-f0-9]{32}$/;
export const isReferralCode = value => typeof value === 'string' && CODE.test(value);

export const RECORD_REFERRAL_REGISTRATION = `INSERT INTO referral_registration_sources (student_id,teacher_id)
  SELECT ?,id FROM referral_teachers WHERE code=? AND active=1
  ON CONFLICT(student_id) DO NOTHING`;

const REQUEST_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export const referralError = (status, message, code) => Object.assign(new Error(message), { status, code });

function requiredText(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw referralError(422, `Enter ${label} using 1 to ${max} characters.`);
  }
  return value.trim();
}

function teacherContact(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  if (typeof value !== 'string' || value.length > 64 || validateAccountField('phone', value)) {
    throw referralError(422, 'Enter a valid WhatsApp number including the country code.');
  }
  return normalizePhone(value);
}

function integer(value, min, max, message) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw referralError(422, message);
  return value;
}

export const referralId = value => integer(value, 1, Number.MAX_SAFE_INTEGER, 'Invalid ID.');
const offsetOf = value => integer(value ?? '0', 0, Number.MAX_SAFE_INTEGER - PAGE_SIZE, 'Invalid page offset.');

function searchOf(value = '') {
  if (value.length > 100) throw referralError(422, 'Search can be up to 100 characters.');
  return value.trim();
}

const activeReferral = 'NOT EXISTS (SELECT 1 FROM teacher_referral_removals removed WHERE removed.student_id=r.student_id)';
const signupReferral = `EXISTS (SELECT 1 FROM referral_registration_sources source
  WHERE source.student_id=r.student_id AND source.teacher_id=r.teacher_id)`;
const teacherFields = `t.id,t.name,t.code,t.rate_bps AS rateBps,t.active,t.version,t.created_at AS createdAt,
  (SELECT contact_number FROM teacher_contact_numbers WHERE teacher_id=t.id) AS contactNumber,
  (SELECT COUNT(*) FROM teacher_referrals r WHERE r.teacher_id=t.id AND ${activeReferral}) AS studentCount,
  (SELECT COUNT(*) FROM teacher_referrals r WHERE r.teacher_id=t.id AND ${activeReferral} AND ${signupReferral}) AS signupCount,
  (SELECT COUNT(*) FROM teacher_referral_sales s WHERE s.teacher_id=t.id) AS saleCount,
  COALESCE((SELECT SUM(s.amount_minor) FROM teacher_referral_sales s WHERE s.teacher_id=t.id),0) AS grossMinor,
  COALESCE((SELECT SUM(s.commission_minor) FROM teacher_referral_sales s WHERE s.teacher_id=t.id),0) AS earnedMinor,
  COALESCE((SELECT SUM(s.commission_minor) FROM teacher_referral_sales s WHERE s.teacher_id=t.id
    AND s.id > COALESCE((SELECT MAX(p.through_sale_id) FROM teacher_referral_payouts p WHERE p.teacher_id=t.id),0)),0) AS owedMinor,
  COALESCE((SELECT SUM(p.amount_minor) FROM teacher_referral_payouts p WHERE p.teacher_id=t.id),0) AS paidMinor,
  COALESCE((SELECT MAX(s.id) FROM teacher_referral_sales s WHERE s.teacher_id=t.id AND s.commission_minor > 0
    AND s.id > COALESCE((SELECT MAX(p.through_sale_id) FROM teacher_referral_payouts p WHERE p.teacher_id=t.id),0)),0) AS payoutThroughSaleId`;

const saleFields = `s.id,s.student_id AS studentId,a.username,s.plan,s.amount_minor AS amountMinor,s.rate_bps AS rateBps,
  s.commission_minor AS commissionMinor,s.payment_reference AS paymentReference,s.recorded_at AS recordedAt,
  (SELECT p.id FROM teacher_referral_payouts p WHERE p.teacher_id=s.teacher_id AND s.commission_minor > 0
     AND s.id > p.after_sale_id AND s.id <= p.through_sale_id) AS payoutId`;

const payoutFields = 'id,amount_minor AS amountMinor,recorded_at AS recordedAt,reference,through_sale_id AS throughSaleId';

function teacherRecord(row) {
  return row ? { ...row, platformMinor:row.grossMinor - row.earnedMinor, active:Boolean(row.active) } : null;
}

function page(rows, offset) {
  return { items:rows.slice(0, PAGE_SIZE), nextOffset:rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null };
}

export function createTeacherReferralStore(database, { now = () => new Date().toISOString() } = {}) {
  const query = (sql, ...args) => database.prepare(sql).bind(...args);
  const all = async (sql, ...args) => (await query(sql, ...args).all()).results;
  const findTeacher = async id => teacherRecord(await query(`SELECT ${teacherFields} FROM referral_teachers t WHERE t.id=?`, id).first());
  async function teacherOrThrow(id) {
    const teacher = await findTeacher(id);
    if (!teacher) throw referralError(404, 'Teacher not found.');
    return teacher;
  }

  async function attribution(studentId) {
    const row = await query(`SELECT t.code,t.name AS teacherName FROM teacher_referrals r
      JOIN referral_teachers t ON t.id=r.teacher_id WHERE r.student_id=? AND ${activeReferral}`, studentId).first();
    return row ? { status:'attributed', ...row } : { status:'unattributed' };
  }

  const unavailable = () => referralError(404, 'This referral link is unavailable.', 'unavailable');
  const eligibleStudent = `a.id=? AND a.staff_role IS NULL AND a.account_type!='banned'
    AND a.access_disabled=0 AND s.token_hash=? AND s.expires_at>?`;

  return {
    statements:createStatementStore(database,now),
    attribution,
    async invitation(code) {
      if (!isReferralCode(code)) throw unavailable();
      const teacher = await query('SELECT name AS teacherName FROM referral_teachers WHERE code=? AND active=1', code).first();
      if (!teacher) throw unavailable();
      return teacher;
    },
    async confirm(studentId, code, sessionToken) {
      if (!isReferralCode(code)) throw unavailable();
      if (!sessionToken) throw referralError(401, 'Sign in to continue.');
      const tokenHash = createHash('sha256').update(sessionToken).digest('hex');
      const recordedAt = now();
      // Check the invitation, current session and eligibility in the same statement
      // as the write. The student key keeps the first association, including removals.
      await query(`INSERT INTO teacher_referrals (student_id, teacher_id, attributed_at)
        SELECT a.id,t.id,? FROM accounts a JOIN sessions s ON s.account_id=a.id
        CROSS JOIN referral_teachers t
        WHERE ${eligibleStudent} AND t.code=? AND t.active=1
        ON CONFLICT(student_id) DO NOTHING`, recordedAt, studentId, tokenHash, recordedAt, code).run();

      const state = await query(`SELECT r.student_id AS referredId,t.code,t.name AS teacherName,
        m.student_id AS removedId,(SELECT 1 FROM referral_teachers WHERE code=? AND active=1) AS activeInvitation
        FROM accounts a JOIN sessions s ON s.account_id=a.id
        LEFT JOIN teacher_referrals r ON r.student_id=a.id
        LEFT JOIN referral_teachers t ON t.id=r.teacher_id
        LEFT JOIN teacher_referral_removals m ON m.student_id=r.student_id
        WHERE ${eligibleStudent}`, code, studentId, tokenHash, now()).first();
      if (!state) throw referralError(403, 'This account cannot perform this action.');
      if (state.removedId) throw referralError(409, 'This referral was removed.', 'removed');
      if (state.referredId && (state.code === code || state.activeInvitation)) {
        return { status:'attributed', code:state.code, teacherName:state.teacherName };
      }
      throw unavailable();
    },
    async list(params) {
      const offset = offsetOf(params.get('offset'));
      const search = searchOf(params.get('search') ?? '');
      let code = search;
      if (search.includes('?')) {
        try { code = new URL(search, 'https://referral.example').searchParams.get('ref') || ''; }
        catch { code = ''; }
      }
      const studentId = /^\d+$/.test(search) && Number.isSafeInteger(Number(search)) ? Number(search) : null;
      const [rows, totals] = await Promise.all([
        all(`SELECT ${teacherFields} FROM referral_teachers t WHERE instr(lower(t.name),lower(?))>0 OR ?='' OR t.code=?
          OR EXISTS (SELECT 1 FROM teacher_referrals r WHERE r.student_id=? AND r.teacher_id=t.id AND ${activeReferral})
          ORDER BY t.id DESC LIMIT ? OFFSET ?`, search, search, code, studentId, PAGE_SIZE + 1, offset),
        query(`SELECT (SELECT COUNT(*) FROM referral_teachers) AS teacherCount,
          (SELECT COUNT(*) FROM teacher_referrals r WHERE ${activeReferral}) AS studentCount,
          (SELECT COUNT(*) FROM teacher_referrals r WHERE ${activeReferral} AND ${signupReferral}) AS signupCount,
          (SELECT COUNT(*) FROM teacher_referral_sales) AS saleCount,
          COALESCE((SELECT SUM(amount_minor) FROM teacher_referral_sales),0) AS grossMinor,
          COALESCE((SELECT SUM(commission_minor) FROM teacher_referral_sales),0) AS earnedMinor,
          COALESCE((SELECT SUM(commission_minor) FROM teacher_referral_sales),0)
            - COALESCE((SELECT SUM(amount_minor) FROM teacher_referral_payouts),0) AS owedMinor,
          COALESCE((SELECT SUM(amount_minor) FROM teacher_referral_payouts),0) AS paidMinor`).first(),
      ]);
      const { items, nextOffset } = page(rows, offset);
      return { teachers:items.map(teacherRecord), nextOffset,
        totals:{ ...totals, platformMinor:totals.grossMinor - totals.earnedMinor } };
    },
    async create({ name, rateBps, requestId, contactNumber }) {
      const phone = teacherContact(contactNumber);
      name = requiredText(name, 100, 'a teacher name');
      rateBps = integer(rateBps, 0, 10000, 'Commission must be between 0% and 100%.');
      if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) throw referralError(422, 'Invalid teacher request ID.');
      const code = crypto.randomUUID().replaceAll('-', '');
      const insert = query(`INSERT INTO referral_teachers (code, request_id, name, rate_bps, created_at)
        VALUES (?,?,?,?,?) ON CONFLICT(request_id) DO NOTHING`, code, requestId, name, rateBps, now());
      if (phone) {
        await database.batch([insert, query(`INSERT INTO teacher_contact_numbers (teacher_id,contact_number)
          SELECT id,? FROM referral_teachers WHERE code=?`, phone, code)]);
      } else await insert.run();
      const row = await query('SELECT id FROM referral_teachers WHERE request_id=?', requestId).first();
      return { teacher:await teacherOrThrow(row.id) };
    },
    async update(id, { name, rateBps, active, version, contactNumber }) {
      const phone = teacherContact(contactNumber);
      name = requiredText(name, 100, 'a teacher name');
      rateBps = integer(rateBps, 0, 10000, 'Commission must be between 0% and 100%.');
      version = referralId(version);
      if (typeof active !== 'boolean') throw referralError(422, 'Choose whether the link is active.');
      // RETURNING identifies our write even if the same values were changed
      // by another request before our follow-up read.
      const update = query(`UPDATE referral_teachers SET name=?,rate_bps=?,active=?,version=version+1
        WHERE id=? AND version=? RETURNING id`, name, rateBps, Number(active), id, version);
      let changed;
      if (contactNumber === undefined) {
        changed = await update.first();
      } else {
        // Guard both mutations with the reviewed version in a single transaction.
        const contact = phone
          ? query(`INSERT INTO teacher_contact_numbers (teacher_id,contact_number)
              SELECT id,? FROM referral_teachers WHERE id=? AND version=?
              ON CONFLICT(teacher_id) DO UPDATE SET contact_number=excluded.contact_number`, phone,id,version)
          : query(`DELETE FROM teacher_contact_numbers WHERE teacher_id IN
              (SELECT id FROM referral_teachers WHERE id=? AND version=?)`, id,version);
        const [, result] = await database.batch([contact, update]);
        changed = result.results[0];
      }
      const teacher = await teacherOrThrow(id);
      if (!changed && (teacher.version !== version + 1 || teacher.name !== name || teacher.rateBps !== rateBps || teacher.active !== active
        || (contactNumber !== undefined && phone !== teacher.contactNumber))) {
        throw referralError(409, 'This teacher changed during editing. Refresh and try again.');
      }
      return { teacher };
    },
    async detail(id, params) {
      const studentOffset = offsetOf(params.get('studentOffset'));
      const saleOffset = offsetOf(params.get('saleOffset'));
      const payoutOffset = offsetOf(params.get('payoutOffset'));
      const search = searchOf(params.get('studentSearch') ?? '');
      const teacher = await teacherOrThrow(id);
      const [studentRows, saleRows, payoutRows, pendingStatement] = await Promise.all([
        all(`SELECT r.student_id AS id,a.username,r.attributed_at AS attributedAt
          FROM teacher_referrals r LEFT JOIN accounts a ON a.id=r.student_id WHERE r.teacher_id=? AND ${activeReferral}
          AND (?='' OR instr(lower(a.username),lower(?))>0 OR CAST(r.student_id AS TEXT)=?)
          ORDER BY r.student_id DESC LIMIT ? OFFSET ?`, id, search, search, search, PAGE_SIZE + 1, studentOffset),
        all(`SELECT ${saleFields} FROM teacher_referral_sales s LEFT JOIN accounts a ON a.id=s.student_id
          WHERE s.teacher_id=? ORDER BY s.id DESC LIMIT ? OFFSET ?`, id, PAGE_SIZE + 1, saleOffset),
        all(`SELECT ${payoutFields} FROM teacher_referral_payouts WHERE teacher_id=? ORDER BY id DESC LIMIT ? OFFSET ?`,
          id, PAGE_SIZE + 1, payoutOffset),
        query(`SELECT MIN(m.month) AS month FROM teacher_monthly_statements m WHERE m.teacher_id=?
          AND NOT EXISTS(SELECT 1 FROM teacher_referral_payouts p WHERE p.teacher_id=m.teacher_id AND p.through_sale_id=m.through_sale_id)`, id).first(),
      ]);
      const { items:students, nextOffset:nextStudentOffset } = page(studentRows, studentOffset);
      const { items:sales, nextOffset:nextSaleOffset } = page(saleRows, saleOffset);
      const { items:payouts, nextOffset:nextPayoutOffset } = page(payoutRows, payoutOffset);
      return { teacher, students, nextStudentOffset, sales, nextSaleOffset, payouts, nextPayoutOffset,
        pendingStatementMonth:pendingStatement.month, payoutThroughSaleId:teacher.payoutThroughSaleId };
    },
    async recordSale(id, ownerId, { studentId, plan, amountMinor, paymentReference }) {
      studentId = referralId(studentId);
      amountMinor = integer(amountMinor, 1, MAX_SALE_MINOR, 'Enter a valid payment amount in ILS.');
      plan = requiredText(plan, 120, 'a subscription description');
      paymentReference = requiredText(paymentReference, 120, 'a payment reference');
      if (paymentReference.startsWith('grant:')) throw referralError(422, 'This reference format is reserved for subscription grants.');
      // Snapshot the commission and round to the nearest agora in the same
      // write. A reused payment reference can never create a second sale.
      await query(`INSERT INTO teacher_referral_sales
        (student_id,teacher_id,plan,amount_minor,rate_bps,commission_minor,payment_reference,recorded_at,recorded_by)
        SELECT r.student_id,t.id,?,?,t.rate_bps,CAST((?*t.rate_bps+5000)/10000 AS INTEGER),?,?,?
        FROM teacher_referrals r JOIN referral_teachers t ON t.id=r.teacher_id JOIN accounts a ON a.id=r.student_id
        WHERE t.id=? AND r.student_id=? AND ${activeReferral} ON CONFLICT(payment_reference) DO NOTHING`,
        plan, amountMinor, amountMinor, paymentReference, now(), ownerId, id, studentId).run();
      const sale = await query(`SELECT ${saleFields},s.teacher_id AS teacherId FROM teacher_referral_sales s
        LEFT JOIN accounts a ON a.id=s.student_id WHERE s.payment_reference=?`, paymentReference).first();
      if (!sale) throw referralError(404, 'Select a student attributed to this teacher.');
      if (sale.teacherId !== id || sale.studentId !== studentId || sale.plan !== plan || sale.amountMinor !== amountMinor) {
        throw referralError(409, 'This payment reference is already linked to another sale.');
      }
      return { sale };
    },
    async recordPayout(id, ownerId, { throughSaleId, amountMinor, reference, reviewedBalance = false, month = null }, agent) {
      throughSaleId = referralId(throughSaleId);
      amountMinor = integer(amountMinor, 1, Number.MAX_SAFE_INTEGER, 'Enter a valid payout amount.');
      reference = requiredText(reference, 120, 'a payout reference');
      if (typeof reviewedBalance !== 'boolean') throw referralError(422, 'Invalid payout balance scope.');
      if (month !== null && (typeof month !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month))) throw referralError(422,'Choose a valid statement month.');
      // Older clients require the current full balance. Both scopes verify
      // the range and amount atomically so competing payouts cannot reuse it.
      const insert = query(`WITH previous AS (
          SELECT COALESCE(MAX(through_sale_id),0) AS last_id FROM teacher_referral_payouts WHERE teacher_id=?
        ), balance AS (
          SELECT COALESCE(MAX(s.id),0) AS through_id,COALESCE(SUM(s.commission_minor),0) AS amount
          FROM teacher_referral_sales s,previous p WHERE s.teacher_id=?
            AND s.id>p.last_id AND (?=0 OR s.id<=?) AND s.commission_minor>0
        ) INSERT INTO teacher_referral_payouts
          (teacher_id,after_sale_id,through_sale_id,amount_minor,reference,recorded_at,recorded_by)
          SELECT ?,p.last_id,b.through_id,b.amount,?,?,? FROM previous p,balance b
          WHERE b.through_id=? AND b.amount=? AND ${agent ? agentOwnerGuard : '1'} AND (
            (? IS NULL AND NOT EXISTS (SELECT 1 FROM teacher_monthly_statements m WHERE m.teacher_id=?
              AND m.through_sale_id>p.last_id AND m.after_sale_id<b.through_id))
            OR EXISTS (SELECT 1 FROM teacher_monthly_statements m WHERE m.teacher_id=? AND m.month=?
              AND m.after_sale_id=p.last_id AND m.through_sale_id=b.through_id AND m.amount_minor=b.amount)
          ) ON CONFLICT(teacher_id,reference) DO NOTHING`,
        id, id, Number(reviewedBalance), throughSaleId, id, reference, now(), ownerId, throughSaleId, amountMinor, ...(agent ? [ownerId,agent.id] : []), month, id, id, month);
      if (agent) await database.batch([insert,agentAction(database,agent.id,'record-payout',id+'/'+month)]);
      else await insert.run();
      const payout = await query(`SELECT ${payoutFields} FROM teacher_referral_payouts WHERE teacher_id=? AND reference=?
        AND (? IS NULL OR EXISTS (SELECT 1 FROM teacher_monthly_statements m WHERE m.teacher_id=teacher_referral_payouts.teacher_id
          AND m.through_sale_id=teacher_referral_payouts.through_sale_id AND m.month=?))`, id, reference, month, month).first();
      if (!payout || payout.throughSaleId !== throughSaleId || payout.amountMinor !== amountMinor) {
        throw referralError(409, 'The balance changed or this payout reference is already in use. Refresh and review the balance.');
      }
      return { payout };
    },
  };
}
