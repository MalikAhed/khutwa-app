import { agentAction, PAYMENT_AGENT_SCHEMA } from './payment-agent-keys.mjs';
import {createHash, randomUUID} from 'node:crypto';
import {normalizePaymentReplyPhone} from '../lib/payment-reply-phone.js';
import {COURSE_SUBJECTS} from '../data/course.js';
import {superPriceIls} from '../domain/super-prices.js';
import {referralError} from './teacher-referral-store.mjs';

export const PAYMENT_SCHEMA = PAYMENT_AGENT_SCHEMA + `
CREATE TABLE IF NOT EXISTS payment_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL UNIQUE,
  student_id INTEGER NOT NULL,
  subjects TEXT,
  quoted_minor INTEGER NOT NULL CHECK(quoted_minor>0),
  provider TEXT NOT NULL CHECK(provider IN ('bank','palpay','jawwal-pay')),
  created_at TEXT NOT NULL,
  grant_id TEXT UNIQUE REFERENCES student_subscription_grants(request_id),
  reference TEXT, reference_key TEXT, amount_minor INTEGER, difference_reason TEXT,
  verified_at TEXT, verified_by INTEGER, duration TEXT,
  UNIQUE(provider,reference_key)
);
CREATE TABLE IF NOT EXISTS payment_request_contacts (
  request_id TEXT PRIMARY KEY REFERENCES payment_requests(request_id),
  reply_phone TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS payment_requests_inbox ON payment_requests((grant_id IS NULL),id);`;

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const catalog = new Set(COURSE_SUBJECTS.map(subject => subject.id));
const columns = `p.id,p.request_id requestId,p.student_id studentId,a.username studentName,
 p.subjects,p.quoted_minor quotedAmountMinor,p.provider,p.created_at createdAt,p.reference,
 p.amount_minor amountMinor,p.difference_reason differenceReason,p.verified_at verifiedAt,
 p.verified_by verifiedBy,p.duration,p.grant_id grantId`;
const from = 'FROM payment_requests p LEFT JOIN accounts a ON p.student_id=a.id';
const publicRow = ({id,subjects,...row}) => ({...row,orderCode:'KW-'+String(id).padStart(6,'0'),subscriptionSubjects:JSON.parse(subjects),
  status:row.grantId ? 'verified' : 'pending'});

export function createPaymentRequestStore(database, subscriptions) {
  const query = (sql,...args) => database.prepare(sql).bind(...args);
  const detailColumns = columns+', (SELECT reply_phone FROM payment_request_contacts WHERE request_id=p.request_id) replyPhone';
  const get = key => /^KW-\d{6,16}$/.test(key)
    ? query(`SELECT ${detailColumns} ${from} WHERE p.id=?`,Number(key.slice(3))).first()
    : query(`SELECT ${detailColumns} ${from} WHERE p.request_id=?`,key).first();
  async function detail(key) {
    const row = await get(key);
    if (!row) throw referralError(404,'Payment request not found.');
    return publicRow(row);
  }
  async function list(params) {
    const status = params.get('status') ?? 'pending';
    const cursor = Number(params.get('cursor') ?? Number.MAX_SAFE_INTEGER);
    const limit = Number(params.get('limit') ?? 30);
    if (!['pending','verified'].includes(status) || !Number.isSafeInteger(cursor) || cursor<1
      || !Number.isInteger(limit) || limit<1 || limit>100) throw referralError(422,'Invalid inbox filter.');
    const {results} = await query(`SELECT ${columns} ${from} WHERE (p.grant_id IS NULL)=?
      AND p.id<? ORDER BY p.id DESC LIMIT ?`,Number(status==='pending'),cursor,limit+1).all();
    return {requests:results.slice(0,limit).map(publicRow),nextCursor:results.length>limit ? String(results[limit-1].id) : null};
  }
  async function create(studentId,token,body) {
    const {requestId,provider,amountMinor,subscriptionSubjects} = body;
    const replyPhone = normalizePaymentReplyPhone(body.replyPhone);
    if (replyPhone === undefined) throw referralError(422,'Enter a valid WhatsApp number with its country code.');
    if (!uuid.test(requestId) || !['bank','palpay','jawwal-pay'].includes(provider)
      || subscriptionSubjects!==null && (!Array.isArray(subscriptionSubjects) || !subscriptionSubjects.length
        || subscriptionSubjects.length>catalog.size || subscriptionSubjects.some(id => !catalog.has(id))
        || new Set(subscriptionSubjects).size!==subscriptionSubjects.length)) throw referralError(422,'Invalid payment request.');
    const subjects = subscriptionSubjects===null ? null : JSON.stringify([...subscriptionSubjects].sort());
    function replay(row) {
      if (row.studentId!==studentId || row.subjects!==subjects || row.provider!==provider || row.quotedAmountMinor!==amountMinor
        || replyPhone && replyPhone!==row.replyPhone) {
        throw referralError(409,'This request ID belongs to a different checkout.');
      }
      return publicRow(row);
    }
    const previous = await get(requestId);
    if (previous) return replay(previous);
    if (amountMinor!==superPriceIls(subscriptionSubjects)*100) throw referralError(422,'The quoted price changed. Review your selection.');
    const now = new Date().toISOString();
    const insert = query(`INSERT INTO payment_requests(request_id,student_id,subjects,quoted_minor,provider,created_at)
      SELECT ?,a.id,?,?,?,? FROM accounts a JOIN sessions s ON s.account_id=a.id
      WHERE a.id=? AND a.staff_role IS NULL AND a.account_type!='banned' AND a.access_disabled=0
      AND s.token_hash=? AND s.expires_at>? ON CONFLICT(request_id) DO NOTHING`,
      requestId,subjects,amountMinor,provider,now,studentId,createHash('sha256').update(token||'').digest('hex'),now);
    if (replyPhone) {
      await database.batch([insert,query(`INSERT INTO payment_request_contacts(request_id,reply_phone)
        SELECT request_id,? FROM payment_requests WHERE request_id=? AND student_id=? AND changes()=1`,replyPhone,requestId,studentId)]);
    } else await insert.run();
    const row = await get(requestId);
    if (!row) throw referralError(403,'Sign in again to continue.');
    return replay(row);
  }
  async function verify(key,ownerId,token,body,agent) {
    const row = await detail(key);
    if (agent && (body.provider!==row.provider || body.duration!=='year')) throw referralError(422,'Match the saved payment provider and annual plan.');
    key = row.requestId;
    const {amountMinor,duration} = body;
    const reference = typeof body.reference==='string' ? body.reference.normalize('NFKC').trim() : '';
    const referenceKey = reference.replace(/\s+/gu,'').toUpperCase().replace(/[٠-٩]/gu,c => String(c.charCodeAt(0)-1632));
    const reason = typeof body.differenceReason==='string' ? body.differenceReason.trim() : '';
    if (!referenceKey || reference.length>128 || /[\p{Cc}\p{Cf}]/u.test(reference)
      || !Number.isSafeInteger(amountMinor) || amountMinor<1 || amountMinor>100000000
      || !['week','month','year','permanent'].includes(duration) || reason.length>500
      || (amountMinor!==row.quotedAmountMinor && !reason)) throw referralError(422,'Review the transfer reference, amount, duration and any price difference.');
    const replay = saved => {
      if (saved.reference===reference && saved.amountMinor===amountMinor && saved.duration===duration
        && (saved.differenceReason||'')===reason && saved.verifiedBy===ownerId) return saved;
      throw referralError(409,'This request has already been verified with different details.');
    };
    if (row.status==='verified') return replay(row);
    const account = await query('SELECT admin_version version FROM accounts WHERE id=? AND access_disabled=0 AND account_type!=? AND staff_role IS NULL',row.studentId,'banned').first();
    if (!account) throw referralError(409,'This student cannot receive a purchase.');
    const {teacher} = await subscriptions.info(row.studentId);
    const grantId = randomUUID();
    const available = 'NOT EXISTS(SELECT 1 FROM payment_requests WHERE provider=? AND reference_key=?)';
    try {
      await subscriptions.grant(row.studentId,ownerId,token,{requestId:grantId,version:account.version,duration,
        subscriptionSubjects:row.subscriptionSubjects,payment:'paid',amountMinor,
        teacherId:teacher?.id ?? null,teacherRateBps:teacher?.rateBps ?? null},{
        agent,guard:{sql:`a.access_disabled=0 AND a.account_type!='banned' AND EXISTS(SELECT 1 FROM payment_requests
          WHERE request_id=? AND student_id=a.id AND grant_id IS NULL) AND ${available}`,args:[key,row.provider,referenceKey]},
        statements:[query(`UPDATE payment_requests SET grant_id=?,reference=?,reference_key=?,amount_minor=?,
          difference_reason=?,verified_at=(SELECT recorded_at FROM student_subscription_grants WHERE request_id=?),
          verified_by=?,duration=? WHERE request_id=? AND grant_id IS NULL
          AND EXISTS(SELECT 1 FROM student_subscription_grants WHERE request_id=? AND student_id=? AND actor_id=?)`,
          grantId,reference,referenceKey,amountMinor,reason||null,grantId,ownerId,duration,key,grantId,row.studentId,ownerId),...(agent ? [agentAction(database,agent.id,'verify',key)] : [])],
      });
    } catch (error) {
      const saved = await detail(key);
      if (saved.status==='verified') return replay(saved);
      if (await query('SELECT 1 FROM payment_requests WHERE provider=? AND reference_key=?',row.provider,referenceKey).first()) {
        throw referralError(409,'This provider transfer was already used.');
      }
      throw error;
    }
    return detail(key);
  }
  return {create,list,detail,verify};
}
