// @ts-check
import { createAuthClient } from './auth-client.js';

export const REFERRAL_STORAGE_KEY = 'khutwa:teacher-invitation';
// An unaccepted link may carry across a sign-in or reload for one day.
const INVITATION_LIFETIME = 24 * 60 * 60 * 1000;

/** @param {unknown} code @returns {code is string} */
function isReferralCode(code) {
  return typeof code === 'string' && /^[0-9a-f]{32}$/.test(code);
}

/** @typedef {{ id:string, code:string, expiresAt:number }} Candidate */
/** @typedef {Candidate & { teacherName:string }} Invitation */
/** @typedef {{ pending?:Invitation, candidate?:Candidate, confirmed:Record<number,Invitation> }} InvitationState */
/** @typedef {{ code:string, teacherName:string }} Attribution */
/** @typedef {{baseUrl:string, storage:Pick<Storage,'getItem'|'setItem'>, fetchImpl?:typeof fetch, now?:()=>number, locks?:Pick<LockManager,'request'>}} ReferralOptions */

/** @param {ReferralOptions} options */
export function createReferralAttribution({ baseUrl, storage, fetchImpl, now = Date.now, locks = globalThis.navigator?.locks }) {
  const api = createAuthClient({ baseUrl, fetchImpl });
  /** @type {Map<number, Attribution|null>} */
  const attributions = new Map();
  /** @type {Map<number, 'linked'|'existing'|'unavailable'|'removed'|'retry'>} */
  const outcomes = new Map();
  /** @type {Map<number, Promise<void>>} */
  const synchronizations = new Map();
  /** @type {Map<string, Promise<void>>} */
  const validations = new Map();
  /** @type {Set<()=>void>} */
  const subscribers = new Set();
  const notify = () => subscribers.forEach(callback => callback());
  /** @type {InvitationState} */
  let inMemory = { confirmed:{} };
  let memoryOnly = false;
  let invitationIssue = '';

  /** @returns {InvitationState} */
  function read() {
    if (memoryOnly) return inMemory;
    try {
      const state = JSON.parse(storage.getItem(REFERRAL_STORAGE_KEY) || 'null');
      if (!state?.confirmed || typeof state.confirmed !== 'object') return { confirmed:{} };
      return state;
    } catch {
      return inMemory;
    }
  }

  /** @param {InvitationState} state */
  function save(state) {
    inMemory = state;
    try {
      storage.setItem(REFERRAL_STORAGE_KEY, JSON.stringify(state));
      memoryOnly = false;
    } catch {
      memoryOnly = true;
    }
    notify();
  }

  /** @template T @param {string} name @param {()=>T|Promise<T>} callback @returns {Promise<T>} */
  async function locked(name, callback) {
    return locks ? locks.request(`${REFERRAL_STORAGE_KEY}:${name}`, callback) : callback();
  }

  /** @template {Candidate} T @param {T|undefined} value @returns {T|null} */
  const unexpired = value => value && isReferralCode(value.code) && value.expiresAt > now() ? value : null;

  function validate() {
    const candidate = unexpired(read().candidate);
    if (!candidate) return Promise.resolve();
    const running = validations.get(candidate.id);
    if (running) return running;
    const work = (async () => {
      const { ok, status, body } = await api.request(`/invitation?code=${candidate.code}`, { cache:'no-store' });
      await locked('state', () => {
        const state = read();
        if (state.candidate?.id !== candidate.id || !unexpired(candidate)) return;
        const teacherName = body && typeof body === 'object' && 'teacherName' in body && body.teacherName;
        if (ok && typeof teacherName === 'string' && teacherName.trim()) {
          invitationIssue = '';
          delete state.candidate;
          state.pending = { ...candidate, teacherName };
          save(state);
        } else if (status === 404 && body && typeof body === 'object' && 'status' in body && body.status === 'unavailable') {
          invitationIssue = 'unavailable';
          delete state.candidate;
          save(state);
        } else {
          invitationIssue = 'retry';
          notify();
        }
      });
    })().finally(() => validations.delete(candidate.id));
    validations.set(candidate.id, work);
    return work;
  }

  /** @param {number} accountId */
  function synchronize(accountId) {
    const running = synchronizations.get(accountId);
    if (running) return running;
    const work = locked(`account:${accountId}`, async () => {
      const confirmed = read().confirmed[accountId];
      const result = confirmed
        ? await api.request('/confirm', { method:'POST', body:JSON.stringify({ accountId, code:confirmed.code }) })
        : await api.request(`/claim?accountId=${accountId}`, { cache:'no-store' });
      const { ok, status, body } = result;
      if (!body || typeof body !== 'object' || !('status' in body)) {
        if (confirmed) { outcomes.set(accountId, 'retry'); notify(); }
        return;
      }
      const attributedCode = ok && body.status === 'attributed' && 'code' in body && isReferralCode(body.code) && body.code;
      const teacherName = 'teacherName' in body && typeof body.teacherName === 'string' ? body.teacherName : '';
      const unavailable = confirmed && status === 404 && body.status === 'unavailable';
      const removed = status === 409 && body.status === 'removed';
      if (attributedCode) attributions.set(accountId, { code:attributedCode, teacherName });
      else if ((ok && body.status === 'unattributed') || removed) attributions.set(accountId, null);
      if (confirmed && (attributedCode || unavailable || removed)) {
        outcomes.set(accountId, attributedCode ? attributedCode === confirmed.code ? 'linked' : 'existing' : removed ? 'removed' : 'unavailable');
        await locked('state', () => {
          const state = read();
          if (state.confirmed[accountId]?.id === confirmed.id) {
            delete state.confirmed[accountId];
            save(state);
          }
        });
      } else if (confirmed) outcomes.set(accountId, 'retry');
      notify();
    }).finally(() => synchronizations.delete(accountId));
    synchronizations.set(accountId, work);
    return work;
  }

  return Object.freeze({
    /** @param {string|null} code @param {()=>void} [onStored] */
    async capture(code, onStored) {
      if (!isReferralCode(code)) {
        invitationIssue = 'unavailable';
        onStored?.();
        notify();
        return;
      }
      const stored = await locked('state', () => {
        const state = read();
        invitationIssue = '';
        state.candidate = { id:crypto.randomUUID(), code, expiresAt:now() + INVITATION_LIFETIME };
        save(state);
        return !memoryOnly;
      });
      if (stored) onStored?.();
      await validate();
    },
    validate,
    /** @param {number} accountId */
    getCode:(accountId) => attributions.get(accountId)?.code || null,
    /** @param {number|null} accountId */
    getInvitation(accountId) {
      const state = read();
      return { pending:unexpired(state.pending), candidate:unexpired(state.candidate), invitationIssue,
        confirmed:accountId === null ? null : state.confirmed[accountId] ?? null,
        attribution:accountId === null ? null : attributions.get(accountId),
        outcome:accountId === null ? null : outcomes.get(accountId) };
    },
    async getRegistrationCode() {
      await validate();
      return unexpired(read().pending)?.code ?? null;
    },
    synchronize,
    /** @param {number} accountId @param {string} id @param {()=>boolean} isCurrentAccount */
    async confirm(accountId, id, isCurrentAccount) {
      const accepted = await locked('state', () => {
        const state = read();
        const pending = unexpired(state.pending);
        if (!isCurrentAccount() || !pending || pending.id !== id || state.confirmed[accountId]) return false;
        delete state.pending;
        state.confirmed[accountId] = pending;
        outcomes.delete(accountId);
        save(state);
        return true;
      });
      if (accepted) {
        // A read may have started just before acceptance. Let it settle, then
        // send the confirmed invitation if it is still pending.
        const running = synchronizations.get(accountId);
        if (running) await running;
        if (read().confirmed[accountId]?.id === id && isCurrentAccount()) await synchronize(accountId);
      }
    },
    /** @param {string} id */
    async skip(id) {
      await locked('state', () => {
        const state = read();
        if (state.pending?.id !== id) return;
        delete state.pending;
        save(state);
      });
    },
    /** @param {()=>void} listener */
    subscribe(listener) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
  });
}
