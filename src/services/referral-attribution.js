// @ts-check
import { createAuthClient } from './auth-client.js';

const PENDING_REFERRAL_KEY = 'khutwa:pending-teacher-referral';

/** @param {unknown} code @returns {code is string} */
function isReferralCode(code) {
  return typeof code === 'string' && code.length === 32 && /^[0-9a-f]+$/.test(code);
}

/** @typedef {{code:string, accountId?:number}} PendingReferral */
/** @typedef {{baseUrl:string, storage:Pick<Storage,'getItem'|'setItem'|'removeItem'>, fetchImpl?:typeof fetch}} ReferralOptions */

/** @param {ReferralOptions} options */
export function createReferralAttribution({ baseUrl, storage, fetchImpl }) {
  const api = createAuthClient({ baseUrl, fetchImpl });
  /** @type {Map<number,string|null>} */
  const confirmed = new Map();
  /** @type {Map<number,Promise<void>>} */
  const inFlight = new Map();
  /** @type {PendingReferral|null} */
  let pendingInMemory = null;
  let memoryOnly = false;

  /** @returns {PendingReferral|null} */
  function readPending() {
    if (memoryOnly) return pendingInMemory;
    try {
      const pending = JSON.parse(storage.getItem(PENDING_REFERRAL_KEY) || 'null');
      if (!isReferralCode(pending?.code)) return null;
      if (pending.accountId !== undefined && (!Number.isSafeInteger(pending.accountId) || pending.accountId <= 0)) return null;
      return pending;
    } catch {
      return pendingInMemory;
    }
  }

  /** @param {PendingReferral|null} pending */
  function savePending(pending) {
    pendingInMemory = pending;
    try {
      if (pending) storage.setItem(PENDING_REFERRAL_KEY, JSON.stringify(pending));
      else storage.removeItem(PENDING_REFERRAL_KEY);
      memoryOnly = false;
    } catch {
      memoryOnly = true;
    }
  }

  return Object.freeze({
    /** @param {string|null} code */
    capture(code) {
      // Preserve an account-bound claim until the server confirms or rejects it.
      if (isReferralCode(code) && readPending()?.accountId === undefined) savePending({ code });
    },
    /** @param {number} accountId */
    getCode:(accountId) => confirmed.get(accountId) || null,
    /** @param {number} accountId */
    synchronize(accountId) {
      const active = inFlight.get(accountId);
      if (active) return active;
      const pending = readPending();
      const code = pending && (pending.accountId === undefined || pending.accountId === accountId) ? pending.code : null;
      if (!code && confirmed.has(accountId)) return Promise.resolve();
      if (code && pending?.accountId === undefined) savePending({ code, accountId });

      const work = (async () => {
        const result = code
          ? await api.request('/claim', { method:'POST', body:JSON.stringify({ code, accountId }) })
          : await api.request(`/claim?accountId=${accountId}`, { cache:'no-store' });
        const { body } = result;
        if (!body || typeof body !== 'object' || !('status' in body)) return;
        const attributedCode = result.ok && body.status === 'attributed' && 'code' in body && isReferralCode(body.code)
          ? body.code : null;
        const inactive = result.status === 404 && body.status === 'inactive';
        if (attributedCode) confirmed.set(accountId, attributedCode);
        else if (!code && result.ok && body.status === 'unattributed') confirmed.set(accountId, null);
        if (code && (attributedCode || inactive)) {
          const latest = readPending();
          if (latest?.code === code && latest.accountId === accountId) savePending(null);
        }
      })().finally(() => inFlight.delete(accountId));
      inFlight.set(accountId, work);
      return work;
    },
  });
}
