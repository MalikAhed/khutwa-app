import { agentAction,agentOwnerGuard } from './payment-agent-keys.mjs';
import { referralError } from './teacher-referral-store.mjs';

const localDay = new Intl.DateTimeFormat('en-CA', {
  timeZone:'Asia/Hebron', year:'numeric', month:'2-digit', day:'2-digit',
});

function cutoffFor(month, now) {
  if (typeof month !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) {
    throw referralError(422, 'Choose a valid statement month.');
  }
  const [year, number] = month.split('-').map(Number);
  const midnight = Date.UTC(year, number, 1);
  const target = new Date(midnight).toISOString().slice(0, 10);
  // Find the first instant of the next local date, including offset changes.
  let low = midnight - 86400000, high = midnight + 86400000;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (localDay.format(mid) < target) low = mid;
    else high = mid;
  }
  if (Date.parse(now) < high) throw referralError(422, 'Choose a month that has ended in Palestine.');
  return new Date(high).toISOString();
}

const candidates = `WITH balances AS (
  SELECT t.id,t.name,MAX(
    COALESCE((SELECT MAX(p.through_sale_id) FROM teacher_referral_payouts p WHERE p.teacher_id=t.id),0),
    COALESCE((SELECT MAX(m.through_sale_id) FROM teacher_monthly_statements m WHERE m.teacher_id=t.id),0)
  ) AS after_sale_id FROM referral_teachers t
), boundaries AS MATERIALIZED (
  SELECT b.*, (SELECT MIN(later.id) FROM teacher_referral_sales later WHERE later.teacher_id=b.id
    AND later.id>b.after_sale_id AND later.recorded_at>=?1) AS first_later_id FROM balances b
), ranges AS (
  SELECT b.*,MAX(s.id) AS through_sale_id FROM boundaries b JOIN teacher_referral_sales s
    ON s.teacher_id=b.id AND s.id>b.after_sale_id AND s.commission_minor>0
    AND (b.first_later_id IS NULL OR s.id<b.first_later_id)
    GROUP BY b.id
) SELECT ?2 AS month,r.id AS teacher_id,r.name AS teacher_name,r.after_sale_id,r.through_sale_id,
  SUM(s.amount_minor) AS gross_minor,SUM(s.commission_minor) AS amount_minor,COUNT(*) AS sale_count
  FROM ranges r JOIN teacher_referral_sales s ON s.teacher_id=r.id AND s.id>r.after_sale_id AND s.id<=r.through_sale_id
  GROUP BY r.id`;

export function createStatementStore(database, now) {
  const query = (sql,...args) => database.prepare(sql).bind(...args);
  return async function statements(month, ownerId, agent) {
    const stamp = now();
    const cutoff = cutoffFor(month,stamp);
    const token = crypto.randomUUID();
    const operations = [];
    if (ownerId) {
      operations.push(query(`INSERT INTO teacher_statement_months
        SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM teacher_statement_months WHERE month>?) AND ${agent ? agentOwnerGuard : '1'}
        ON CONFLICT(month) DO NOTHING`, month,token,stamp,ownerId,month,...(agent ? [ownerId,agent.id] : [])),
      ...(agent ? [agentAction(database,agent.id,'prepare-month',month)] : []),
      query(`INSERT INTO teacher_monthly_statements SELECT * FROM (${candidates})
        WHERE EXISTS(SELECT 1 FROM teacher_statement_months WHERE preparation_id=?3)`,cutoff,month,token));
    }
    const snapshot = `WITH chosen AS (
      SELECT * FROM teacher_monthly_statements WHERE month=?2
      UNION ALL SELECT * FROM (${candidates}) WHERE NOT EXISTS(SELECT 1 FROM teacher_statement_months WHERE month>=?2)
    )`;
    operations.push(query('SELECT month FROM teacher_statement_months WHERE month>=? ORDER BY month LIMIT 1',month),
      query(`${snapshot} SELECT c.teacher_id AS teacherId,c.teacher_name AS teacherName,c.gross_minor AS grossMinor,
        c.amount_minor AS amountMinor,c.sale_count AS saleCount,c.after_sale_id AS afterSaleId,c.through_sale_id AS throughSaleId,
        CASE WHEN p.id IS NULL THEN 'pending' ELSE 'paid' END AS status,p.reference
        FROM chosen c LEFT JOIN teacher_referral_payouts p ON p.teacher_id=c.teacher_id AND p.through_sale_id=c.through_sale_id
        ORDER BY c.teacher_name,c.teacher_id`,cutoff,month),
      query(`${snapshot} SELECT c.teacher_id AS teacherId,s.id AS saleId,s.student_id AS studentId,s.plan,
        s.amount_minor AS amountMinor,s.rate_bps AS rateBps,s.commission_minor AS commissionMinor,
        s.payment_reference AS paymentReference,s.recorded_at AS recordedAt FROM chosen c JOIN teacher_referral_sales s
        ON s.teacher_id=c.teacher_id AND s.id>c.after_sale_id AND s.id<=c.through_sale_id ORDER BY c.teacher_id,s.id`,cutoff,month));
    const [period,rows,detail] = (await database.batch(operations)).slice(-3).map(result => result.results);
    if (period.length && period[0].month !== month) throw referralError(409,'A later statement month has already been prepared.');
    return {month,prepared:!!period.length,statements:rows,lines:detail,
      grossMinor:rows.reduce((sum,row) => sum+row.grossMinor,0),amountMinor:rows.reduce((sum,row) => sum+row.amountMinor,0)};
  };
}
