export const OFFLINE_EXCEPTION_SCHEMA = `CREATE TABLE IF NOT EXISTS offline_exceptions (
  student_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
);`;
export const READ_OFFLINE_EXCEPTION = 'SELECT enabled FROM offline_exceptions WHERE student_id=?';
