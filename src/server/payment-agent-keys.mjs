import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { referralError } from './teacher-referral-store.mjs';

export const PAYMENT_AGENT_SCHEMA = `
CREATE TABLE IF NOT EXISTS payment_agent_keys (
  id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES accounts(id), label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT,
  window_minute INTEGER NOT NULL DEFAULT 0, calls INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS payment_agent_keys_owner ON payment_agent_keys(owner_id);
CREATE TABLE IF NOT EXISTS payment_agent_actions (
  id INTEGER PRIMARY KEY, key_id TEXT NOT NULL REFERENCES payment_agent_keys(id),
  action TEXT NOT NULL, target TEXT NOT NULL, recorded_at TEXT NOT NULL
);`;

const fields = 'id,label,created_at AS createdAt,expires_at AS expiresAt,revoked_at AS revokedAt';
const digest = token => createHash('sha256').update(token).digest('hex');
const activeOwner = "owner.staff_role='owner' AND owner.access_disabled=0 AND owner.account_type!='banned'";
const currentTime = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
export const agentOwnerGuard = `EXISTS (SELECT 1 FROM accounts owner JOIN payment_agent_keys k ON k.owner_id=owner.id
  WHERE owner.id=? AND k.id=? AND ${activeOwner} AND k.revoked_at IS NULL AND k.expires_at>${currentTime})`;

export function createPaymentAgentKeys(database) {
  const query = (sql,...args) => database.prepare(sql).bind(...args);
  return {
    async list(ownerId) {
      return {keys:(await query(`SELECT ${fields} FROM payment_agent_keys WHERE owner_id=? ORDER BY created_at DESC`,ownerId).all()).results};
    },
    async issue(ownerId,label) {
      if (typeof label !== 'string' || !label.trim() || label.trim().length>80 || /[\p{Cc}\p{Cf}]/u.test(label)) throw referralError(422,'Enter an agent name of up to 80 characters.');
      const id = randomUUID(), token = 'kwpa_'+randomBytes(32).toString('base64url');
      const now = new Date(), end = new Date(now.getTime()+30*86400000);
      const key = await query(`INSERT INTO payment_agent_keys(id,owner_id,label,token_hash,created_at,expires_at)
        SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM payment_agent_keys WHERE owner_id=? AND revoked_at IS NULL AND expires_at>?)<10
        RETURNING ${fields}`,id,ownerId,label.trim(),digest(token),now.toISOString(),end.toISOString(),ownerId,now.toISOString()).first();
      if (!key) throw referralError(409,'Revoke an active agent key before creating another.');
      return {...key,token};
    },
    async revoke(ownerId,id) {
      const key = await query('UPDATE payment_agent_keys SET revoked_at=COALESCE(revoked_at,?) WHERE id=? AND owner_id=? RETURNING id',new Date().toISOString(),id,ownerId).first();
      if (!key) throw referralError(404,'Agent key not found.');
      return {revoked:true};
    },
    async authenticate(header) {
      const match = /^Bearer (kwpa_[A-Za-z0-9_-]{43})$/.exec(header);
      if (!match) throw referralError(401,'Invalid payment agent key.');
      const hash = digest(match[1]), minute = Math.floor(Date.now()/60000);
      const valid = `token_hash=? AND revoked_at IS NULL AND expires_at>${currentTime}
        AND EXISTS(SELECT 1 FROM accounts owner WHERE owner.id=payment_agent_keys.owner_id AND ${activeOwner})`;
      const key = await query(`UPDATE payment_agent_keys SET calls=CASE WHEN window_minute=? THEN calls+1 ELSE 1 END,
        window_minute=? WHERE ${valid} AND (window_minute<>? OR calls<120) RETURNING id,owner_id AS ownerId`,minute,minute,hash,minute).first();
      if (!key && await query(`SELECT 1 FROM payment_agent_keys WHERE ${valid}`,hash).first()) throw referralError(429,'Payment agent request limit reached. Retry next minute.');
      if (!key) throw referralError(401,'Invalid or expired payment agent key.');
      return key;
    },
  };
}

export function agentAction(database,keyId,action,target) {
  return database.prepare(`INSERT INTO payment_agent_actions(key_id,action,target,recorded_at)
    SELECT ?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE changes()=1`).bind(keyId,action,String(target));
}
