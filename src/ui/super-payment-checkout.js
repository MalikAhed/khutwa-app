import { supportWhatsAppUrl } from '../lib/support-contact.js';

import { normalizePaymentReplyPhone } from '../lib/payment-reply-phone.js';

const providers = {bank:'تحويل بنكي', palpay:'بال باي', 'jawwal-pay':'جوّال باي'};

export const checkoutMarkup = `<section class="super-subject-picker" data-checkout hidden aria-labelledby="checkout-title">
  <header class="super-subject-picker__header"><button type="button" class="auth-back" data-checkout-back>رجوع</button>
  <h2 id="checkout-title" tabindex="-1">طلب اشتراك سوبر</h2><p data-checkout-summary></p></header>
  <label>طريقة الدفع <select data-checkout-provider>${Object.entries(providers).map(([id,label]) => `<option value="${id}">${label}</option>`).join('')}</select></label>
  <label>رقم واتساب لاستلام تأكيد التفعيل (اختياري)
    <input data-checkout-phone type="tel" dir="ltr" autocomplete="tel" maxlength="48" aria-describedby="checkout-phone-help"></label>
  <p id="checkout-phone-help">أدخل رقم واتساب الذي تريد أن نرسل إليه التأكيد، أو تابع دون رقم.</p>
  <p role="status" data-checkout-status></p>
  <button type="button" class="system-action system-action--gold" data-checkout-save>حفظ الطلب وفتح واتساب</button>
  <a class="system-action system-action--gold" data-checkout-chat target="_blank" rel="noopener noreferrer" hidden>فتح واتساب</a>
</section>`;

export function mountPaymentCheckout(dialog, getContact) {
  const panel = dialog.querySelector('[data-checkout]');
  const backButton = panel.querySelector('[data-checkout-back]');
  const provider = panel.querySelector('select');
  const phone = panel.querySelector('[data-checkout-phone]');
  const save = panel.querySelector('[data-checkout-save]');
  const chat = panel.querySelector('a');
  const status = panel.querySelector('[role=status]');
  let order, previous, version = 0;
  function back() {
    version++;
    panel.hidden = true;
    previous.panel.hidden = false;
    dialog.dataset.step = previous.step;
    dialog.setAttribute('aria-labelledby',previous.title);
    previous.trigger.focus();
  }
  backButton.addEventListener('click', back);
  save.addEventListener('click', async () => {
    if (save.disabled) return;
    const attempt = ++version;
    const accountId = getContact()?.accountId;
    if (!accountId || accountId !== order.accountId) {
      status.textContent = 'سجّل الدخول مجددًا لإتمام الطلب.';
      return;
    }
    const replyPhone = normalizePaymentReplyPhone(phone.value);
    if (replyPhone === undefined) {
      phone.setAttribute('aria-invalid','true');
      phone.focus();
      status.textContent = 'تحقّق من رقم واتساب أو اتركه فارغًا.';
      return;
    }
    phone.removeAttribute('aria-invalid');
    phone.disabled = true;
    save.disabled = true;
    provider.disabled = true;
    status.textContent = 'جارٍ حفظ الطلب…';
    // Reserve the tab during the gesture. The external destination is set only after acknowledgement.
    const popup = window.open('about:blank','_blank');
    if (popup) popup.opener = null;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(),20000);
    try {
      const body = {accountId, provider:provider.value, amountMinor:order.amountMinor, subscriptionSubjects:order.ids};
      let key = 'khutwa:payment-request:' + JSON.stringify(body);
      if (replyPhone) {
        const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key + replyPhone));
        key += ':' + [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
        body.replyPhone = replyPhone;
      }
      let requestId = localStorage.getItem(key);
      if (!requestId) {
        requestId = crypto.randomUUID();
        localStorage.setItem(key,requestId);
      }
      const response = await fetch('/api/payment-requests', {method:'POST',signal:controller.signal,credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,requestId})});
      if (!response.ok) throw new Error(String(response.status));
      const record = await response.json();
      if (record.requestId !== requestId || Number(record.studentId) !== accountId) throw new Error('invalid');
      if (attempt !== version || !panel.isConnected || getContact()?.accountId !== accountId) { popup?.close(); return; }
      if (record.status === 'verified') {
        localStorage.removeItem(key);
        status.textContent = 'تم تأكيد دفع الطلب السابق وتفعيله. يمكنك إنشاء طلب تجديد جديد.';
        save.textContent = 'إنشاء طلب تجديد جديد وفتح واتساب';
        save.disabled = provider.disabled = phone.disabled = false;
        popup?.close();
        return;
      }
      const referral = getContact()?.referralCode;
      const message = [
        'طلب اشتراك خطوة سوبر',
        `رقم الطلب: ${record.orderCode || requestId}`, '',
        `اسم الطالب: ${record.studentName}`,
        `معرّف الحساب: ${record.studentId}`, '',
        `الخطة: ${order.planLabel}`,
        `المواد: ${order.label}`,
        `المبلغ: ${record.quotedAmountMinor / 100} شيكل`,
        `طريقة الدفع: ${providers[record.provider]}`,
      ];
      if (referral) message.push(`رمز إحالة المعلّم: ${referral}`);
      chat.href = supportWhatsAppUrl(message.join('\n'));
      chat.hidden = false;
      save.hidden = true;
      status.textContent = `حُفظ طلبك رقم ${record.orderCode || requestId}. أرسل رسالة واتساب لإتمام الدفع.`;
      if (popup && !popup.closed) popup.location.replace(chat.href);
    } catch (error) {
      popup?.close();
      if (attempt === version && panel.isConnected) {
        status.textContent = error.message === '401' ? 'سجّل الدخول مجددًا لإتمام الطلب.' : 'تعذّر تأكيد حفظ الطلب. تحقّق من الاتصال وأعد المحاولة.';
        save.disabled = false;
        provider.disabled = phone.disabled = false;
      }
    } finally {clearTimeout(deadline);}
  });
  return {back, open(plan, subjects, trigger) {
    version++;
    previous = {panel:dialog.querySelector(dialog.dataset.step === 'subjects' ? '[data-super-picker]' : '.energy-depletion__layout'),
      step:dialog.dataset.step || 'plans', title:dialog.getAttribute('aria-labelledby'),trigger};
    order = {planLabel:plan.label, accountId:getContact()?.accountId, ids:subjects.length ? subjects.map(s => s.id).sort() : null,
      label:subjects.length ? subjects.map(s => s.name).join('، ') : plan.label,amountMinor:plan.priceIls * 100 * (subjects.length || 1)};
    panel.querySelector('[data-checkout-summary]').textContent = `${order.label} · ${order.amountMinor / 100} ₪ / سنة`;
    status.textContent = '';
    save.textContent = 'حفظ الطلب وفتح واتساب';
    const accountPhone = getContact()?.phone;
    phone.value = normalizePaymentReplyPhone(accountPhone) ? accountPhone : '';
    phone.removeAttribute('aria-invalid');
    phone.disabled = provider.disabled = save.disabled = save.hidden = false;
    chat.hidden = true;
    chat.removeAttribute('href');
    previous.panel.hidden = true;
    panel.hidden = false;
    dialog.dataset.step = 'checkout';
    dialog.setAttribute('aria-labelledby','checkout-title');
    dialog.scrollTop = 0;
    panel.querySelector('h2').focus();
  }};
}
