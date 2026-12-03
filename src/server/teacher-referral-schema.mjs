// Keep the ledger when a student account is removed. Student display names
// are looked up from the current accounts table and are not copied here.
export const TEACHER_REFERRAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS referral_teachers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  request_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  rate_bps INTEGER NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS teacher_contact_numbers (
  teacher_id INTEGER PRIMARY KEY REFERENCES referral_teachers(id),
  contact_number TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS referral_registration_sources (
  student_id INTEGER PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES referral_teachers(id)
);
CREATE TABLE IF NOT EXISTS teacher_referrals (
  student_id INTEGER PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES referral_teachers(id),
  attributed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS teacher_referrals_teacher_idx ON teacher_referrals(teacher_id, student_id);
CREATE TABLE IF NOT EXISTS teacher_referral_sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES teacher_referrals(student_id),
  teacher_id INTEGER NOT NULL REFERENCES referral_teachers(id),
  plan TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 100000000),
  rate_bps INTEGER NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  commission_minor INTEGER NOT NULL CHECK (commission_minor BETWEEN 0 AND amount_minor),
  payment_reference TEXT NOT NULL UNIQUE,
  recorded_at TEXT NOT NULL,
  recorded_by INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS teacher_referral_sales_teacher_idx ON teacher_referral_sales(teacher_id, id);
CREATE INDEX IF NOT EXISTS teacher_referral_sales_student_idx ON teacher_referral_sales(student_id, id);
CREATE TABLE IF NOT EXISTS teacher_referral_payouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL REFERENCES referral_teachers(id),
  after_sale_id INTEGER NOT NULL,
  through_sale_id INTEGER NOT NULL CHECK (through_sale_id > after_sale_id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  reference TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  recorded_by INTEGER NOT NULL,
  UNIQUE (teacher_id, reference),
  UNIQUE (teacher_id, through_sale_id)
);
CREATE TABLE IF NOT EXISTS teacher_statement_months (
  month TEXT PRIMARY KEY, preparation_id TEXT NOT NULL UNIQUE, prepared_at TEXT NOT NULL, prepared_by INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS teacher_monthly_statements (
  month TEXT NOT NULL REFERENCES teacher_statement_months(month),
  teacher_id INTEGER NOT NULL REFERENCES referral_teachers(id), teacher_name TEXT NOT NULL,
  after_sale_id INTEGER NOT NULL, through_sale_id INTEGER NOT NULL,
  gross_minor INTEGER NOT NULL, amount_minor INTEGER NOT NULL, sale_count INTEGER NOT NULL,
  PRIMARY KEY (month,teacher_id), UNIQUE (teacher_id,through_sale_id)
);
CREATE TABLE IF NOT EXISTS teacher_referral_removals (
  student_id INTEGER PRIMARY KEY REFERENCES teacher_referrals(student_id),
  teacher_id INTEGER NOT NULL REFERENCES referral_teachers(id),
  removed_at TEXT NOT NULL,
  removed_by INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS student_subscription_grants (
  request_id TEXT PRIMARY KEY,
  student_id INTEGER NOT NULL,
  student_version INTEGER NOT NULL,
  actor_id INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  teacher_id INTEGER REFERENCES referral_teachers(id),
  payment TEXT NOT NULL CHECK (payment IN ('paid','free','access-only')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor BETWEEN 0 AND 100000000),
  plan TEXT NOT NULL,
  subjects TEXT,
  expires_at TEXT,
  recorded_at TEXT NOT NULL,
  UNIQUE(student_id, student_version)
);`;
