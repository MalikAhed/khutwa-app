import {escapeHtml as esc} from '../lib/dom.js';
import {formatIls} from './student-dashboard-view.js';

const months = '/api/owner/teachers/statements';
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const orderCode = /^KW-\d{6,}$/i;
const transferCommand = /^I received\s+₪\s*(\d{1,7}(?:\.\d{1,2})?)\s+through\s+(PalPay|Jawwal Pay|Bank transfer)\s+for\s+(KW-\d{6,}),\s*transfer reference\s+([\p{L}\p{N}][\p{L}\p{N}._/-]{0,119}?)\.\s*Grant access\.?$/iu;
const providerIds = {palpay:'palpay','jawwal pay':'jawwal-pay','bank transfer':'bank'};
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;

export function installPaymentHelper(root, {request, openRequest, clearReview}) {
  root.innerHTML = `<details><summary>Payment command helper</summary>
    <p>Use <code>pending</code> to review incoming requests, <code>grant KW-000001</code> to open transfer verification,
    <code>prepare YYYY-MM</code> to review a month, or <code>payout YYYY-MM TEACHER-ID</code> to record a completed transfer.</p>
    <p>To fill a transfer for review, enter <code>I received ₪30 through PalPay for KW-000001, transfer reference 73592. Grant access</code>.
    Use PalPay, Jawwal Pay, or Bank transfer.</p>
    <p>Or paste the student's WhatsApp message and ask to grant access and reply. Review the saved order, then enter the transfer details from your payment account.</p>
    <form data-command><label>Command <textarea name="command" rows="4" dir="auto" required maxlength="8000" autocomplete="off" spellcheck="false"></textarea></label>
    <button class="button button-outline">Run command</button></form><p role="status"></p><div data-result></div></details>`;
  const form = root.querySelector('[data-command]');
  const input = form.elements.command;
  const output = root.querySelector('[data-result]');
  const status = root.querySelector('[role=status]');
  let busy = false;
  let next = null;
  let confirm = null;

  async function run(fn) {
    if (busy) return;
    busy = true;
    form.querySelector('button').disabled = true;
    status.textContent = 'Working…';
    try {
      await fn();
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message || 'Request failed. Try again.';
    } finally {
      busy = false;
      form.querySelector('button').disabled = false;
    }
  }

  async function pending(cursor) {
    const query = new URLSearchParams({status:'pending',limit:'10'});
    if (cursor) query.set('cursor',cursor);
    const page = await request('/api/owner/payment-requests?' + query);
    next = page.nextCursor;
    output.innerHTML = page.requests.length ? `<p>Confirm each transfer in your payment records before granting access.</p><ul>${page.requests.map(row =>
      `<li><button type="button" class="button button-outline" data-open="${esc(row.requestId)}">Review ${esc(row.studentName || row.studentId)}</button> ${esc(row.orderCode)} · ${esc(formatIls(row.quotedAmountMinor))}</li>`).join('')}</ul>${next ? '<button type="button" class="button button-outline" data-more>Next requests</button>' : ''}` : '<p>No pending requests.</p>';
  }

  function renderMonth(data) {
    output.innerHTML = `<p>${esc(data.month)} · ${data.prepared ? 'Prepared' : 'Preview'} · teacher commissions ${esc(formatIls(data.amountMinor))}</p>
      <ul>${data.statements.map(s => `<li>${esc(s.teacherName)} · ID ${esc(s.teacherId)} · ${esc(formatIls(s.amountMinor))} · ${esc(s.status)} ${esc(s.reference)}</li>`).join('')}</ul>`;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    void run(async () => {
      clearReview();
      next = null;
      confirm = null;
      output.replaceChildren();
      const command = input.value.trim();
      if (command.includes('\n')) {
        const codes = new Set(Array.from(command.matchAll(/(?:^|[^A-Za-z0-9_-])(KW-\d{6,16})(?![A-Za-z0-9_-])/gi), match => match[1].toUpperCase()));
        if (codes.size !== 1) throw new Error('Paste a message containing exactly one distinct order code.');
        return openRequest([...codes][0], {fromStudentMessage:true});
      }
      const transfer = command.match(transferCommand);
      if (transfer) {
        const [, amount, provider, code, reference] = transfer;
        const amountMinor = Math.round(Number(amount) * 100);
        if (amountMinor < 1 || amountMinor > 100000000) throw new Error('Enter an amount between ₪0.01 and ₪1,000,000.');
        return openRequest(code.toUpperCase(), {amountMinor, provider:providerIds[provider.toLowerCase()], reference});
      }
      const [verb, arg, teacherId, extra] = command.split(/\s+/);
      if (verb === 'pending' && !arg) return pending();
      if (verb === 'grant' && (orderCode.test(arg) || uuid.test(arg)) && !teacherId) return openRequest(orderCode.test(arg) ? arg.toUpperCase() : arg);
      if (!monthPattern.test(arg) || extra || !(verb === 'prepare' && !teacherId || verb === 'payout' && teacherId)) {
        throw new Error('Use one of the commands shown above with the exact order code or teacher ID.');
      }
      const data = await request(months + '?month=' + encodeURIComponent(arg));
      if (verb === 'prepare') {
        renderMonth(data);
        if (!data.prepared) {
          output.insertAdjacentHTML('beforeend','<button type="button" data-confirm class="button button-primary">Confirm month preparation</button>');
          confirm = async () => renderMonth(await request(months,{body:{month:arg}}));
        }
        return;
      }
      const s = data.statements.find(row => String(row.teacherId) === teacherId);
      if (!s) throw new Error('No statement matches this teacher ID for the selected month.');
      if (!data.prepared) throw new Error('Prepare this month before recording a payout.');
      const detail = `${arg} · ${s.teacherName} · ID ${s.teacherId} · ${formatIls(s.amountMinor)}`;
      if (s.status === 'paid') {
        output.textContent = detail + ' · Paid · ' + s.reference;
        return;
      }
      output.innerHTML = `<p>${esc(detail)} · ${esc(s.saleCount)} sales through sale ${esc(s.throughSaleId)}</p>
        <label>Completed transfer reference <input data-ref required maxlength="160"></label>
        <button type="button" class="button button-primary" data-confirm>Confirm transfer already sent</button>`;
      confirm = async () => {
        const field = output.querySelector('[data-ref]');
        const reference = field.value.trim();
        if (!reference) throw new Error('Enter the reference from the completed transfer.');
        field.readOnly = true;
        await request('/api/owner/teachers/' + encodeURIComponent(teacherId) + '/payouts', {
          body:{month:arg, throughSaleId:s.throughSaleId, amountMinor:s.amountMinor, reference, reviewedBalance:true}
        });
        output.textContent = detail + ' · Recorded payout · ' + reference;
      };
    });
  });

  output.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    if (button.hasAttribute('data-open')) void run(() => openRequest(button.dataset.open));
    if (button.hasAttribute('data-more') && next) void run(() => pending(next));
    if (button.hasAttribute('data-confirm') && confirm) void run(async () => {
      await confirm();
      confirm = null;
    });
  });
}
