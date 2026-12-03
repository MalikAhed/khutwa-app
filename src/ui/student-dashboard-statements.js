import { escapeHtml as esc } from '../lib/dom.js';

const endpoint = '/api/owner/teachers/statements';
const calendar = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Hebron',year:'numeric',month:'2-digit',day:'2-digit'});
const currency = new Intl.NumberFormat('en-IL', {style:'currency',currency:'ILS'});
const money = minor => currency.format(minor / 100);

export function mountTeacherStatements(root,request,refreshTotals) {
  const [year,month] = calendar.format(new Date()).split('-').map(Number);
  const previous = new Date(Date.UTC(year,month-2)).toISOString().slice(0,7);
  root.innerHTML = `<h2>Monthly teacher statements</h2>
    <form class="teacher-search-row" data-month><label>Statement month <input name="month" type="month" value="${previous}" max="${previous}" required></label>
    <button class="button button-outline">Review month</button></form>
    <p role="status" aria-live="polite"></p><div data-results></div>`;
  const picker = root.querySelector('[name=month]');
  const results = root.querySelector('[data-results]');
  const status = root.querySelector('[role=status]');
  let reviewed, busy = false;
  function render(data) {
    reviewed = data;
    results.innerHTML = `<p><strong>${esc(data.month)}</strong> · ${data.prepared ? 'Prepared' : 'Preview'} ·
      ${data.statements.length} teachers · Gross sales ${money(data.grossMinor)} · Commission ${money(data.amountMinor)}</p>
      ${data.prepared ? '' : '<button type="button" class="button button-primary" data-prepare>Prepare statements</button>'}
      ${data.statements.map(row => `<details><summary><strong dir="auto">${esc(row.teacherName)}</strong> · ${money(row.amountMinor)} · ${row.status === 'paid' ? 'Paid' : 'Pending'}</summary>
        <ul>${data.lines.filter(line => line.teacherId === row.teacherId).map(line => `<li>#${line.studentId} · ${esc(line.plan)} · ${esc(line.paymentReference)} · ${money(line.amountMinor)} × ${line.rateBps/100}% = ${money(line.commissionMinor)}</li>`).join('')}</ul>
        ${row.status === 'paid' ? `<p>Transfer reference: ${esc(row.reference)}</p>` : !data.prepared ? '' : `<form data-settle="${row.teacherId}">
        <label>Completed transfer reference <input name="reference" maxlength="120" required></label>
        <button class="button button-primary">Record transfer of ${money(row.amountMinor)}</button></form>`}</details>`).join('')}`;
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    root.inert = true;
    status.textContent = 'Loading…';
    try { render(await action()); status.textContent = ''; }
    catch (error) { status.textContent = error.message || 'Could not load statements. Try again.'; }
    finally { busy = false; root.inert = false; }
  }
  picker.addEventListener('input',() => { reviewed = null; results.replaceChildren(); status.textContent = ''; });
  root.addEventListener('submit',event => {
    event.preventDefault();
    const form = event.target;
    if (form.hasAttribute('data-month')) {
      void run(() => request(endpoint+'?month='+encodeURIComponent(picker.value)));
    } else if (form.hasAttribute('data-settle') && reviewed?.prepared) {
      const row = reviewed.statements.find(item => String(item.teacherId) === form.dataset.settle);
      void run(async () => {
        await request(`/api/owner/teachers/${row.teacherId}/payouts`,{method:'POST',body:{
          month:reviewed.month,throughSaleId:row.throughSaleId,amountMinor:row.amountMinor,
          reference:form.elements.reference.value,reviewedBalance:true,
        }});
        refreshTotals();
        return request(endpoint+'?month='+encodeURIComponent(reviewed.month));
      });
    }
  });
  root.addEventListener('click',event => {
    if (event.target.closest('[data-prepare]') && reviewed && !reviewed.prepared) {
      void run(() => request(endpoint,{method:'POST',body:{month:reviewed.month}}));
    }
  });
}
