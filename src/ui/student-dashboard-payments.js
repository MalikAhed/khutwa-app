import { escapeHtml as esc } from '../lib/dom.js';
import { normalizePaymentReplyPhone } from '../lib/payment-reply-phone.js';
import { COURSE_SUBJECTS } from '../data/course.js';
import { date,formatIls } from './student-dashboard-view.js';
import { installPaymentHelper } from './student-dashboard-payment-helper.js';

const endpoint = '/api/owner/payment-requests';
const providers = {bank:'Bank transfer',palpay:'PalPay','jawwal-pay':'Jawwal Pay'};
const subjectNames = ids => ids?.map(id => COURSE_SUBJECTS.find(s => s.id === id)?.name || id).join('، ') || 'جميع المواد';

export function mountPayments(panel,{request}) {
  panel.innerHTML = `<div data-payment-helper></div><section class="teacher-panel panel"><div class="teacher-toolbar">
    <h2>Payment inbox</h2><button class="button button-outline" data-payment-refresh>Refresh</button></div>
    <div class="teacher-detail-actions"><button class="button button-outline" data-payment-list="pending">Open requests</button>
    <button class="button button-outline" data-payment-list="verified">Receipt history</button></div>
    <form class="teacher-search-row" data-payment-find><label>Request number <input name="requestId" required></label>
    <button class="button button-outline">Find request</button></form>
    <p data-payment-status role="status"></p><div data-payment-rows></div>
    <button class="button button-outline" data-payment-more hidden>Load more</button></section>
    <section class="teacher-panel panel" data-payment-detail hidden></section>`;
  const rows = panel.querySelector('[data-payment-rows]');
  const detail = panel.querySelector('[data-payment-detail]');
  const status = panel.querySelector('[role=status]');
  const more = panel.querySelector('[data-payment-more]');
  let filter = 'pending', cursor, listController, detailController, active, timer, paginated = false, saving = false;

  async function refresh(append = false, background = false) {
    listController?.abort();
    const controller = listController = new AbortController();
    if (!append && !background) {rows.replaceChildren();cursor = null;paginated = false;}
    if (!background) more.hidden = true;
    panel.querySelectorAll('[data-payment-list]').forEach(button => button.setAttribute('aria-pressed',String(button.dataset.paymentList === filter)));
    if (!background) status.textContent = 'Loading payments…';
    try {
      const params = new URLSearchParams({status:filter});
      if (append && cursor) params.set('cursor',cursor);
      const data = await request(`${endpoint}?${params}`,{signal:controller.signal});
      if (controller.signal.aborted) return;
      const fragment = document.createDocumentFragment();
      const previousIds = new Set([...rows.children].map(button => button.dataset.requestId));
      const currentIds = new Set(data.requests.map(row => row.requestId));
      if (background && !paginated) {
        for (const button of [...rows.children]) if (!currentIds.has(button.dataset.requestId)) button.remove();
      }
      for (const row of data.requests) {
        if (previousIds.has(row.requestId)) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'payment-row';
        button.dataset.requestId = row.requestId;
        button.innerHTML = `<span><strong><bdi>${esc(row.studentName)}</bdi></strong><small>${esc(row.orderCode || row.requestId)} · <bdi>${esc(subjectNames(row.subscriptionSubjects))}</bdi> · ${date(row.createdAt)}</small></span><strong>${formatIls(row.amountMinor ?? row.quotedAmountMinor)}</strong>`;
        fragment.append(button);
      }
      if (background) rows.prepend(fragment); else rows.append(fragment);
      if (append) paginated = true;
      if (!background || !paginated) cursor = data.nextCursor;
      more.hidden = !cursor;
      status.textContent = rows.children.length ? '' : filter === 'pending' ? 'No open payment requests.' : 'No verified receipts yet.';
    } catch (error) { if (!controller.signal.aborted && !background) {status.textContent = error.message;more.hidden = !cursor;} }
    finally {if (listController === controller) listController = null;}
  }

  function render(record) {
    active = record;
    detail.hidden = false;
    const verified = record.status === 'verified';
    const subjects = subjectNames(record.subscriptionSubjects);
    detail.innerHTML = `<h2 tabindex="-1">${verified ? 'Verified receipt' : 'Review payment'}</h2>
      <p><strong><bdi>${esc(record.studentName)}</bdi></strong> · Account ${esc(record.studentId)}</p>
      <dl class="payment-facts">${[['Request number',record.orderCode || record.requestId],['Subjects',subjects],['Plan','Annual'],['Payment method',providers[record.provider]],['Quoted amount',formatIls(record.quotedAmountMinor)],['Requested',date(record.createdAt)],...(verified ? [['Reference',record.reference],['Received',formatIls(record.amountMinor)],...(record.differenceReason ? [['Amount difference',record.differenceReason]] : []),['Verified',date(record.verifiedAt)],['Verified by',`Account ${record.verifiedBy}`]] : [])].map(([label,value])=>`<div><dt>${label}</dt><dd><bdi>${esc(value)}</bdi></dd></div>`).join('')}</dl>
      ${verified ? `<label>Reply to student<textarea readonly data-payment-reply dir="rtl"></textarea></label><button class="button button-outline" data-copy-reply>Copy reply</button>
      <div data-reply-form><label>Student’s WhatsApp number, including country code
      <input type="tel" dir="ltr" name="phone" autocomplete="off" aria-describedby="reply-phone-help" placeholder="+970…"></label>
      <p class="field-help" id="reply-phone-help">${record.replyPhone ? 'The student provided this WhatsApp number for their confirmation. You can change it before opening the draft.' : 'Use the number from the student’s WhatsApp conversation, or copy the reply into that chat.'}</p>
      <a class="button button-primary" data-send-reply target="_blank" rel="noopener noreferrer" hidden>Open WhatsApp draft</a></div>`
      : `<form data-payment-verify><label>Transaction reference<input name="reference" required maxlength="120" autocomplete="off"></label>
      <details><summary>Received a different amount?</summary><label>Received amount (ILS)<input type="number" name="amount" min=".01" step=".01" value="${record.quotedAmountMinor/100}" required></label>
      <label>Reason for the difference<input name="reason" maxlength="500"></label></details>
      <p>Confirm the transfer in your payment account before granting access.</p>
      <button class="button button-primary" type="submit">Approve payment and grant access</button></form>`}
      <p role="status"></p>`;
    if (verified) detail.querySelector('textarea').value = `مرحبًا ${record.studentName}، تم تأكيد دفعتك وتفعيل اشتراكك في خطوة سوبر.\n\nرقم الطلب: ${record.orderCode || record.requestId}\nالمبلغ المستلم: ${record.amountMinor/100} شيكل\nالمواد: ${subjects}\n\nافتح خطوة بحسابك لتبدأ الدراسة.`;
    if (verified && record.replyPhone) {
      const phone = detail.querySelector('[name=phone]');
      phone.value = '+' + record.replyPhone;
      updateReplyDestination(phone);
    }
    detail.querySelector('h2').focus();
  }
  async function openRequest(requestId, transfer) {
    if (saving) return;
    detailController?.abort();
    const controller = detailController = new AbortController();
    detail.hidden = false;
    detail.textContent = 'Loading request…';
    try {
      const record = await request(`${endpoint}/${encodeURIComponent(requestId)}`,{signal:controller.signal});
      if (controller.signal.aborted) return;
      if (transfer && (record.orderCode !== requestId || !transfer.fromStudentMessage && record.provider !== transfer.provider)) {
        throw new Error('The order code or payment method does not match the transfer. Check the original request.');
      }
      if (transfer && !transfer.fromStudentMessage && record.status === 'verified' && (record.reference !== transfer.reference || record.amountMinor !== transfer.amountMinor)) {
        throw new Error('This order already has a receipt with different transfer details.');
      }
      render(record);
      if (transfer && record.status === 'pending') {
        const form = detail.querySelector('[data-payment-verify]');
        if (transfer.fromStudentMessage) {
          form.insertAdjacentHTML('afterbegin', `<label>Provider in your transfer record<select name="receivedProvider" required>
            <option value="">Choose provider</option>${Object.entries(providers).map(([key,label]) => `<option value="${key}">${label}</option>`).join('')}</select></label>`);
          form.elements.amount.value = '';
          form.querySelector('summary').textContent = 'Transfer amount from your payment account';
        } else {
          form.elements.reference.value = transfer.reference;
          form.elements.amount.value = String(transfer.amountMinor / 100);
        }
        form.querySelector('details').open = true;
      }
    } catch (error) {if (!controller.signal.aborted) detail.textContent = error.message;}
  }
  async function verify(form) {
    if (saving || !active) return;
    const record = active;
    const data = new FormData(form);
    const amountMinor = Math.round(Number(data.get('amount')) * 100);
    const differenceReason = String(data.get('reason')).trim();
    const feedback = detail.querySelector('[role=status]');
    if (data.has('receivedProvider') && data.get('receivedProvider') !== record.provider) {
      feedback.textContent = 'The transfer provider does not match this order.';return;
    }
    if (amountMinor !== record.quotedAmountMinor && !differenceReason) {
      feedback.textContent = 'Enter the reason for the amount difference.';return;
    }
    saving = true;
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const result = await request(`${endpoint}/${encodeURIComponent(record.requestId)}/verify`,{body:{
        reference:String(data.get('reference')).trim(),amountMinor,duration:'year',differenceReason}});
      if (!panel.hidden && active === record) {render(result);void refresh();}
    } catch (error) {feedback.textContent = error.message;}
    finally {saving = false;button.disabled = false;}
  }
  panel.addEventListener('click',async event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.requestId) void openRequest(button.dataset.requestId);
    if (button.hasAttribute('data-payment-refresh')) void refresh();
    if (button.hasAttribute('data-payment-more')) void refresh(true);
    if (button.dataset.paymentList && !saving) {
      filter = button.dataset.paymentList;
      detailController?.abort();active = null;detail.hidden = true;void refresh();
    }
    if (button.hasAttribute('data-copy-reply')) {
      const reply = detail.querySelector('textarea');
      try {await navigator.clipboard.writeText(reply.value);detail.querySelector('[role=status]').textContent = 'Reply copied.';}
      catch {reply.focus();reply.select();detail.querySelector('[role=status]').textContent = 'Copy the selected reply.';}
    }
  });
  function updateReplyDestination(phone) {
    const digits = normalizePaymentReplyPhone(phone.value);
    const link = detail.querySelector('[data-send-reply]');
    phone.setAttribute('aria-invalid',String(digits === undefined));
    link.hidden = !digits;
    if (digits) link.href = `https://wa.me/${digits}?text=${encodeURIComponent(detail.querySelector('[data-payment-reply]').value)}`;
    else link.removeAttribute('href');
  }
  detail.addEventListener('input',event => {
    if (event.target.matches('[data-reply-form] input[name=phone]')) updateReplyDestination(event.target);
  });
  panel.addEventListener('submit',event => {
    if (event.target.matches('[data-payment-verify]')) {event.preventDefault();void verify(event.target);}
    if (event.target.matches('[data-payment-find]')) {event.preventDefault();void openRequest(String(new FormData(event.target).get('requestId')).trim());}
  });
  installPaymentHelper(panel.querySelector('[data-payment-helper]'),{request,openRequest,clearReview() {
    if (saving) throw new Error('Wait for the current payment to finish.');
    detailController?.abort();
    active = null;
    detail.replaceChildren();
    detail.hidden = true;
  }});
  return {show() {
    clearInterval(timer);
    timer = setInterval(() => {
      if (!document.hidden && filter === 'pending' && !saving && !listController) void refresh(false,true);
    },15000);
    return refresh();
  },hide() {clearInterval(timer);listController?.abort();detailController?.abort();active = null;detail.hidden = true;}};
}
