// @ts-check
import { REFERRAL_STORAGE_KEY } from '../services/referral-attribution.js';
import { supportWhatsAppUrl } from '../lib/support-contact.js';

/** @param {{ container:HTMLElement, service:ReturnType<typeof import('../services/learner-session.js').createLearnerSession>, attribution:ReturnType<typeof import('../services/referral-attribution.js').createReferralAttribution> }} options */
export function mountReferralInvitation({ container, service, attribution }) {
  const card = document.createElement('section');
  card.className = 'referral-invitation';
  card.dataset.referralInvitation = '';
  card.dir = 'rtl';
  card.setAttribute('aria-label', 'دعوة المعلّم');
  card.innerHTML = `
    <p role="status"></p>
    <div class="referral-invitation__actions">
      <button type="button" class="system-action system-action--compact system-action--primary" data-referral-confirm>تأكيد الدعوة</button>
      <button type="button" class="system-action system-action--compact" data-referral-skip>تخطّي</button>
      <button type="button" class="system-action system-action--compact" data-referral-retry>إعادة المحاولة</button>
      <a class="system-action system-action--compact" data-referral-review target="_blank" rel="noopener noreferrer">طلب مراجعة الدعوة</a>
      <button type="button" class="system-action system-action--compact" data-referral-dismiss>إغلاق</button>
    </div>`;
  const status = /** @type {HTMLParagraphElement} */ (card.querySelector('p'));
  const [confirm, skip, retry, dismiss] = card.querySelectorAll('button');
  const review = /** @type {HTMLAnchorElement} */ (card.querySelector('a'));
  if (!status || !confirm || !skip || !retry || !review || !dismiss) return;
  review.href = supportWhatsAppUrl('مرحبًا، أودّ طلب مراجعة دعوة المعلّم المرتبطة بحسابي في خطوة.');
  container.prepend(card);

  const accountId = service.getReferralAccountId;
  let dismissed = '';
  let inProgress = false;
  let expiryTimer = 0;
  let currentView = '';
  /** @type {{accountId:number, invitationId:string}|null} */
  let displayedConfirmation = null;
  /** @type {string|null} */
  let displayedInvitation = null;

  /** @param {string} text */
  function bdi(text) {
    const span = document.createElement('bdi');
    span.textContent = text;
    return span;
  }

  function render() {
    const id = accountId();
    const { pending, candidate, invitationIssue, confirmed, attribution:linked, outcome } = attribution.getInvitation(id);
    clearTimeout(expiryTimer);
    const expiresAt = Math.min(pending?.expiresAt ?? Infinity, candidate?.expiresAt ?? Infinity);
    if (Number.isFinite(expiresAt)) expiryTimer = window.setTimeout(render, Math.max(1, expiresAt - Date.now()));
    const view = JSON.stringify([id, pending, candidate, invitationIssue, confirmed, linked, outcome, inProgress, dismissed]);
    if (view === currentView) return;
    currentView = view;
    const messages = {
      linked:'تم ربط حسابك بدعوة المعلّم.',
      existing:'هذا الحساب مرتبط مسبقًا بدعوة معلّم.',
      removed:'لا يمكن ربط دعوة معلّم بهذا الحساب.',
      unavailable:'دعوة المعلّم غير متاحة الآن.',
    };
    const notice = outcome && outcome !== 'retry' ? messages[outcome]
      : invitationIssue === 'unavailable' ? messages.unavailable : '';
    displayedConfirmation = null;
    displayedInvitation = null;
    const dismissalKey = String(id) + ':' + notice;
    card.hidden = id === null;
    confirm.hidden = skip.hidden = retry.hidden = review.hidden = dismiss.hidden = true;
    confirm.disabled = skip.disabled = retry.disabled = inProgress;
    if (id === null) return;
    if (confirmed) {
      status.textContent = outcome === 'retry'
        ? 'لم نتلقَّ تأكيد الربط بعد. أعد المحاولة عند الاتصال بالإنترنت.'
        : 'جارٍ تأكيد الدعوة…';
      retry.hidden = outcome !== 'retry';
    } else if (pending) {
      displayedInvitation = pending.id;
      if (linked) {
        status.replaceChildren('حساب ', bdi(service.getLearnerDisplayName()), ' مرتبط مسبقًا بدعوة ',
          bdi(linked.teacherName || 'معلّم'), '.');
        review.hidden = linked.code === pending.code;
      } else {
        status.replaceChildren('هل تريد ربط حساب ', bdi(service.getLearnerDisplayName()),
          ' بدعوة المعلّم ', bdi(pending.teacherName), '؟');
        displayedConfirmation = { accountId:id, invitationId:pending.id };
        confirm.hidden = false;
      }
      skip.hidden = false;
    } else if (candidate) {
      status.textContent = invitationIssue === 'retry'
        ? 'تعذّر التحقّق من الدعوة. أعد المحاولة عند الاتصال بالإنترنت.'
        : 'جارٍ التحقّق من دعوة المعلّم…';
      retry.hidden = invitationIssue !== 'retry';
    } else if (notice && dismissed !== dismissalKey) {
      status.textContent = notice;
      review.hidden = outcome !== 'existing';
      dismiss.hidden = false;
    } else card.hidden = true;
  }

  /** @param {()=>Promise<void>} action */
  async function run(action) {
    if (inProgress) return;
    inProgress = true;
    render();
    try { await action(); }
    finally { inProgress = false; render(); }
  }

  confirm.addEventListener('click', () => {
    const selected = displayedConfirmation;
    if (selected) {
      dismissed = '';
      void run(() => attribution.confirm(selected.accountId, selected.invitationId, () => accountId() === selected.accountId));
    }
  });
  skip.addEventListener('click', () => {
    const id = displayedInvitation;
    if (id) void run(() => attribution.skip(id));
  });
  retry.addEventListener('click', () => {
    const id = accountId();
    if (id !== null) void run(() => attribution.getInvitation(id).confirmed ? attribution.synchronize(id) : attribution.validate());
  });
  dismiss.addEventListener('click', () => {
    // The notice text is the visible receipt for this account.
    dismissed = String(accountId()) + ':' + status.textContent;
    render();
  });
  attribution.subscribe(render);
  service.subscribe(render);
  window.addEventListener('storage', event => {
    if (event.key === REFERRAL_STORAGE_KEY) {
      const id = accountId();
      try {
        const previous = JSON.parse(event.oldValue || 'null');
        if (id !== null && previous?.confirmed?.[id] && !attribution.getInvitation(id).confirmed) void attribution.synchronize(id);
      } catch {
        // A damaged storage value cannot supply evidence of a completed request.
      }
      render();
    }
  });
  window.addEventListener('online', () => {
    const id = accountId();
    void attribution.validate();
    if (id !== null && attribution.getInvitation(id).confirmed) void attribution.synchronize(id);
  });
  render();
}
