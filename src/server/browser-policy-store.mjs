import { createHash } from 'node:crypto';
import { MAX_ENERGY, energyDay } from '../domain/learner-resources.js';

// Existing SQLite and D1 installations must keep the same daily reservations.
const ENERGY_ATTEMPTS_TABLE = 'browser_heart_attempts';

export const BROWSER_POLICY_SCHEMA = `
CREATE INDEX IF NOT EXISTS account_devices_token_idx ON account_devices(token_hash);
CREATE TABLE IF NOT EXISTS ${ENERGY_ATTEMPTS_TABLE} (
  token_hash TEXT NOT NULL, day TEXT NOT NULL, account_id INTEGER NOT NULL,
  update_id TEXT NOT NULL, digest TEXT NOT NULL,
  PRIMARY KEY(token_hash,day,account_id,update_id)
);`;

// The same statements run against local SQLite and the existing shared D1.
export function sqliteBrowserDatabase(database) {
  const execute = Symbol('execute');
  return {
    prepare(sql) {
      return {bind(...args) {
        const all = () => ({results:database.prepare(sql).all(...args)});
        return {
          [execute]:all,
          first:async () => database.prepare(sql).get(...args),
          all:async () => all(),
          run:async () => database.prepare(sql).run(...args),
        };
      }};
    },
    async batch(statements) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(statement => statement[execute]());
        database.exec('COMMIT');
        return results;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

export function createBrowserPolicyStore(database, { now = Date.now } = {}) {
  const query = (sql, ...args) => database.prepare(sql).bind(...args);
  return {
    async claimDevice(accountId, { kind, tokenHash }) {
      await query('INSERT OR IGNORE INTO account_devices VALUES(?,?,?,?)', Number(accountId), kind, tokenHash, new Date(now()).toISOString()).run();
      return Boolean(await query('SELECT 1 FROM account_devices WHERE account_id=? AND token_hash=?', Number(accountId), tokenHash).first());
    },
    async remaining(tokenHash, day = energyDay(now())) {
      const row = await query(`SELECT COUNT(*) AS used FROM ${ENERGY_ATTEMPTS_TABLE} WHERE token_hash=? AND day=?`, tokenHash, day).first();
      return Math.max(0, MAX_ENERGY - Number(row.used));
    },
    async reserve(tokenHash, accountId, input) {
      const day = energyDay(now());
      const digest = createHash('sha256').update(JSON.stringify(Object.keys(input).sort().map(key => [key,input[key]]))).digest('hex');
      // One atomic statement arbitrates all account Durable Objects and tabs.
      await query(`INSERT OR IGNORE INTO ${ENERGY_ATTEMPTS_TABLE}
        SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM ${ENERGY_ATTEMPTS_TABLE} WHERE token_hash=? AND day=?) < ?`,
      tokenHash, day, Number(accountId), input.id, digest, tokenHash, day, MAX_ENERGY).run();
      const row = await query(`SELECT digest FROM ${ENERGY_ATTEMPTS_TABLE} WHERE token_hash=? AND day=? AND account_id=? AND update_id=?`, tokenHash, day, Number(accountId), input.id).first();
      if (row && row.digest !== digest) throw Object.assign(new Error('An update ID cannot be reused with different data.'), {status:409});
      return row ? { tokenHash, day, accountId:Number(accountId), updateId:input.id, digest } : null;
    },
    async release({ tokenHash, day, accountId, updateId, digest }) {
      await query(`DELETE FROM ${ENERGY_ATTEMPTS_TABLE} WHERE token_hash=? AND day=? AND account_id=? AND update_id=? AND digest=?`, tokenHash, day, accountId, updateId, digest).run();
    },
  };
}
