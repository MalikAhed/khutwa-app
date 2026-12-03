import { validateAccountField } from '../domain/account.js';
import { mountTeacherStatements } from './student-dashboard-statements.js';
import { escapeHtml as esc } from '../lib/dom.js';
import { icon } from './student-dashboard-view.js';

const endpoint = '/api/owner/teachers';
const numbers = new Intl.NumberFormat('en');
const currency = new Intl.NumberFormat('en-IL', {style:'currency', currency:'ILS'});
const percent = new Intl.NumberFormat('en', {style:'percent', maximumFractionDigits:2});
const dates = new Intl.DateTimeFormat('en', {dateStyle:'medium', timeZone:'Asia/Hebron'});
const referralUnavailable = 'Add teacher is unavailable until the referral service is published on this server.';
const endpointMissing = error => [404, 405, 501].includes(error.status);
const money = amount => Number.isSafeInteger(amount) ? currency.format(amount / 100) : '—';
const rate = basisPoints => percent.format(basisPoints / 10000);
const date = value => Number.isFinite(Date.parse(value)) ? dates.format(new Date(value)) : '—';
const count = value => Number.isSafeInteger(value) ? numbers.format(value) : '—';
const teacherPath = id => `${endpoint}/${encodeURIComponent(id)}`;
const referralLink = code => new URL(`/?${new URLSearchParams({ref:code})}`, window.location.origin).href;

const sections = [
  {key:'students', label:'Linked students', countKey:'studentCount', cursor:'nextStudentOffset', query:'studentOffset'},
  {key:'sales', label:'Paid sales', countKey:'saleCount', cursor:'nextSaleOffset', query:'saleOffset'},
  {key:'payouts', label:'Payouts', cursor:'nextPayoutOffset', query:'payoutOffset'},
];

function action(label, name, style = 'outline', attributes = '') {
  return `<button type="button" class="button button-${style}" data-teacher-action="${name}" ${attributes}>${label}</button>`;
}

function facts(items, className) {
  return `<dl class="${className}">${items.map(([label,value,glyph]) => `<div>${glyph ? `<span class="teacher-fact-icon">${icon(glyph)}</span>` : ''}<dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
}

function earningsFacts(totals, className, additionalFacts = []) {
  const earned = totals?.earnedMinor ?? (totals ? totals.paidMinor + totals.owedMinor : null);
  return facts([
    ['Gross sales', money(totals?.grossMinor)],
    ['Lifetime teacher earnings', money(earned)],
    ['Lifetime platform share', money(totals?.platformMinor ?? (totals ? totals.grossMinor - earned : null))],
    ['Commission paid', money(totals?.paidMinor)],
    ['Payable now', money(totals?.owedMinor)],
    ...additionalFacts,
  ], className);
}

function workspaceTotals(totals) {
  return `${earningsFacts(totals, 'teacher-facts teacher-workspace-facts')}
    ${facts([
    ['Teachers', totals ? count(totals.teacherCount) : '—', 'teacher'],
    ['Linked students', count(totals?.studentCount), 'users'],
    ['New signups', count(totals?.signupCount), 'teacher'],
    ['Paid sales', count(totals?.saleCount), 'card'],
  ], 'teacher-facts teacher-workspace-facts')}
    ${Number.isSafeInteger(totals?.signupCount)
      ? '<p class="teacher-hint teacher-signup-hint">New signups count accounts created with a referral link and still linked to that teacher. Tracking starts with the confirmation rollout.</p>'
      : ''}`;
}

function statusBadge(active) {
  return `<span class="teacher-badge${active ? ' is-active' : ''}">${active ? 'Active' : 'Inactive'}</span>`;
}

function person(name, caption = '') {
  return `<span class="teacher-person"><span class="teacher-initial" aria-hidden="true">${esc(Array.from(name)[0]?.toLocaleUpperCase() ?? '•')}</span><span><strong dir="auto">${esc(name)}</strong>${caption ? `<small dir="auto">${esc(caption)}</small>` : ''}</span></span>`;
}

function table(headers, rows, label, className = '') {
  return `<table class="teacher-table ${className}" aria-label="${label}" role="table">
    <thead role="rowgroup"><tr role="row">${headers.map(header => `<th scope="col" role="columnheader">${header || '<span class="visually-hidden">Actions</span>'}</th>`).join('')}</tr></thead>
    <tbody role="rowgroup">${rows.map(row => `<tr role="row">${row.map((cell,index) => `<td role="cell"${headers[index] ? ` data-label="${headers[index]}"` : ''}>${cell}</td>`).join('')}</tr>`).join('')}</tbody>
  </table>`;
}

function empty(title, message, glyph = 'users') {
  return `<div class="teacher-empty">${icon(glyph)}<h3>${title}</h3><p>${message}</p></div>`;
}

function contactLink(teacher) {
  if (!/^\+[1-9]\d{6,14}$/.test(teacher.contactNumber)) return '';
  return `<a class="button button-outline" href="https://wa.me/${teacher.contactNumber.slice(1)}" target="_blank" rel="noopener noreferrer">WhatsApp <bdi>${esc(teacher.name)}</bdi></a>`;
}

function teacherDirectory(teachers) {
  return table(['Teacher', 'Status', 'Rate', 'Linked students', 'New signups', 'Paid sales', 'Payable now', ''], teachers.map(teacher => [
    person(teacher.name), statusBadge(teacher.active), rate(teacher.rateBps), count(teacher.studentCount),
    count(teacher.signupCount), count(teacher.saleCount),
    `<strong>${money(teacher.owedMinor)}</strong>`,
    action('View', 'open', 'soft', `data-id="${esc(teacher.id)}" aria-label="View ${esc(teacher.name)}"`) + contactLink(teacher),
  ]), 'Teachers', 'teacher-directory');
}

function teacherRecords(data, section, search) {
  if (section === 'students') {
    if (!data.students.length) return empty(search ? 'No matching students' : 'No linked students yet', search ? 'Try a different username or student ID.' : 'Students will appear here once they confirm the referral link while signed in.');
    const rows = data.students.map(student => {
      const name = student.fullName || student.username || 'Deleted student';
      const accountId = `ID ${student.id}`;
      const caption = student.username && student.username !== name ? `${student.username} · ${accountId}` : accountId;
      return [person(name, caption), date(student.attributedAt),
        student.username ? action('Record sale', 'sale', 'soft', `data-id="${esc(student.id)}" aria-label="Record sale for ${esc(name)}"`) : ''];
    });
    return table(['Student', 'Referred', ''], rows, 'Linked students');
  }

  if (section === 'sales') {
    if (!data.sales.length) return empty('No recorded sales', 'Open the Linked students tab to record a confirmed subscription payment.', 'card');
    return table(['Student', 'Plan', 'Sale', 'Commission', 'Recorded', 'Status'], data.sales.map(sale => [
      `<strong dir="auto">${esc(sale.username || 'Deleted student')}</strong>`,
      `<span dir="auto">${esc(sale.plan)}</span><small dir="auto">${esc(sale.paymentReference)}</small>`, money(sale.amountMinor),
      `<strong>${money(sale.commissionMinor)}</strong><small>${rate(sale.rateBps)}</small>`, date(sale.recordedAt),
      sale.payoutId ? '<span class="teacher-badge is-active">Paid</span>' : sale.commissionMinor ? '<span class="teacher-badge">Owed</span>' : '—',
    ]), 'Subscription sales');
  }

  if (!data.payouts.length) return empty('No recorded payouts', 'Payouts appear after you record a transfer to this teacher.', 'card');
  return table(['Amount', 'Reference', 'Recorded'], data.payouts.map(payout => [
    `<strong>${money(payout.amountMinor)}</strong>`, `<span dir="auto">${esc(payout.reference)}</span>`, date(payout.recordedAt),
  ]), 'Teacher payouts');
}

function searchForm(kind, label, value = '', placeholder = label) {
  return `<form class="teacher-search" role="search" aria-label="${label}" data-teacher-form="${kind}">
    <label class="teacher-search-field">${icon('search')}<span class="visually-hidden">${label}</span><input type="search" name="search" placeholder="${placeholder}" value="${esc(value)}" maxlength="100" autocomplete="off"></label>
    <button type="submit" class="button button-outline">Search</button></form>`;
}

function dialogMarkup(id, label = '') {
  return `<dialog class="teacher-dialog ${id === 'teacher-editor' ? 'teacher-editor' : ''}" data-teacher-dialog="${id}" aria-labelledby="${id}-title">
    <div class="teacher-dialog-bar"><h2 id="${id}-title">${label}</h2><button type="button" class="icon-button" data-teacher-action="close" aria-label="Close" autofocus>${icon('close')}</button></div>
    <p class="teacher-status" data-teacher-status role="status"></p><div data-teacher-body></div></dialog>`;
}

function detailHeader(data) {
  const {teacher} = data;
  return `<div class="teacher-detail-actions">${statusBadge(teacher.active)}<span>${rate(teacher.rateBps)} commission</span><div>${contactLink(teacher)}${action('Edit teacher', 'edit')}${teacher.active ? action('Remove teacher', 'remove', 'danger') : action('Reactivate teacher', 'reactivate')}</div></div>
    <div class="teacher-share">
      <label><span>Referral link</span><input data-referral-link readonly value="${esc(referralLink(teacher.code))}"></label>
      ${action('Copy link', 'copy')}
      ${teacher.active ? '' : '<p class="teacher-hint">This link is inactive. Existing students and commissions stay on this record.</p>'}
    </div>
    ${earningsFacts(teacher, 'teacher-facts teacher-detail-facts', [['New signups through this link', count(teacher.signupCount)]])}
    <div class="teacher-record-nav"><div class="teacher-segments" role="group" aria-label="Referral records">
        ${sections.map(item => `<button type="button" data-teacher-action="tab" data-section="${item.key}" aria-pressed="false">${item.label}${item.countKey ? ` <span>${count(teacher[item.countKey])}</span>` : ''}</button>`).join('')}
      </div>${data.pendingStatementMonth ? `<span>Record the ${esc(data.pendingStatementMonth)} transfer in Monthly teacher statements.</span>` : data.payoutThroughSaleId != null && teacher.owedMinor > 0 ? action('Record payout', 'payout', 'primary') : ''}</div>
    <div data-teacher-records></div><div class="teacher-footer">${action('Load more', 'more-records', 'outline', 'hidden')}</div>`;
}

function formContents(mode, teacher, student) {
  if (mode === 'remove' || mode === 'reactivate') {
    const name = `<strong dir="auto">${esc(teacher.name)}</strong>`;
    return mode === 'remove'
      ? `<p class="teacher-hint" id="teacher-status-change-description">Remove ${name} from the active roster? Their link will stop accepting new referrals. Existing referrals, sales, commissions, and payouts are kept. You can reactivate the teacher from the inactive roster.</p>`
      : `<p class="teacher-hint" id="teacher-status-change-description">Return ${name} to the active roster and let their existing link accept new referrals?</p>`;
  }

  if (mode === 'sale') return `<p class="teacher-hint">Record a confirmed subscription payment for <strong dir="auto">${esc(student.fullName || student.username)}</strong>. The teacher’s current rate applies when you save.</p>
    <label>Plan<input name="plan" maxlength="120" placeholder="e.g. Annual, all subjects" required></label>
    <label>Amount received (ILS)<input type="number" inputmode="decimal" name="amount" min="0.01" max="1000000" step="0.01" placeholder="0.00" required></label>
    <label>Payment reference<input name="reference" maxlength="120" required><small>Use a unique receipt or transfer reference for this payment.</small></label>`;

  if (mode === 'payout') return `<p class="teacher-hint" id="teacher-payout-description">Record <strong>${money(teacher.owedMinor)}</strong> in commission for <strong dir="auto">${esc(teacher.name)}</strong>. Send the money separately before recording the transfer. This settles the commission included in this balance. New sales will be payable separately.</p>
    <label>Transfer reference<input name="reference" maxlength="120" required><small>Use the receipt or a unique internal reference for this transfer.</small></label>
    <label class="teacher-transfer-confirmation"><input type="checkbox" name="transferred" required><span>I have paid this amount to the teacher.</span></label>`;

  return `<label>Teacher name<input name="name" maxlength="100" value="${esc(teacher?.name)}" dir="auto" required></label>
    <label>WhatsApp number (optional)<input type="tel" name="contactNumber" value="${esc(teacher?.contactNumber)}" maxlength="64" dir="ltr" placeholder="+970…" autocomplete="off"></label>
    <div class="teacher-rate-field">
      <label for="teacher-rate">Commission (%)</label>
      <div class="teacher-rate-input"><input id="teacher-rate" type="text" inputmode="decimal" name="rate" value="${teacher ? teacher.rateBps / 100 : ''}" placeholder="15 or 12.5" aria-describedby="teacher-rate-hint teacher-rate-error" required><span aria-hidden="true">%</span></div>
      <small id="teacher-rate-hint">${teacher ? 'Rate changes apply to future sales.' : 'Enter the agreed percentage for each confirmed payment.'}</small>
      <small id="teacher-rate-error" class="teacher-field-error" role="alert" hidden></small>
    </div>`;
}

function explainError(error, fallback, conflict = 'The record changed. Refresh the page before trying again.') {
  if (error.status === 401) return 'Your session expired. Sign in again to continue.';
  if (error.status === 403) return 'Only the workspace owner can manage referrals.';
  if (error.status === 409) return conflict;
  if (error.status === 400 || error.status === 422) return 'Check the information you entered and try again.';
  if (error.status === 429) return 'Too many requests. Wait a moment and try again.';
  return fallback;
}

export function createTeacherWorkspace(root, {request}) {
  root.innerHTML = `<div data-teacher-totals>${workspaceTotals()}</div>
    <section class="teacher-panel" aria-labelledby="teacher-directory-title">
      <div class="teacher-toolbar"><h2 id="teacher-directory-title">Teacher directory</h2><div>${action(icon('refresh'), 'refresh', 'outline', 'aria-label="Refresh teachers" title="Refresh teachers"')}${action(`${icon('plus')}Add teacher`, 'create', 'primary', 'disabled aria-describedby="teacher-directory-status"')}</div></div>
      <div class="teacher-search-row">
        <div class="teacher-segments" role="group" aria-label="Teacher roster">
          <button type="button" data-teacher-action="filter" data-id="active" aria-pressed="true">Active teachers</button>
          <button type="button" data-teacher-action="filter" data-id="inactive" aria-pressed="false">Inactive teachers</button>
        </div>
        ${searchForm('search', 'Search teachers', '', 'Teacher name, link, or student ID')}
      </div>
      <p id="teacher-directory-status" class="teacher-status" data-teacher-status role="status"></p><div data-teacher-list></div>
      <div class="teacher-footer">${action('Load more teachers', 'more', 'outline', 'hidden')}</div>
    </section><section class="teacher-panel" data-statements></section>${dialogMarkup('teacher-details', 'Teacher details')}${dialogMarkup('teacher-editor')}`;

  const find = selector => root.querySelector(selector);
  mountTeacherStatements(find('[data-statements]'), request, () => void loadList());
  const list = find('[data-teacher-list]');
  const totals = find('[data-teacher-totals]');
  const listStatus = find('.teacher-panel [data-teacher-status]');
  const listMore = find('[data-teacher-action="more"]');
  const addTeacher = find('[data-teacher-action="create"]');
  const details = find('[data-teacher-dialog="teacher-details"]');
  const detailBody = details.querySelector('[data-teacher-body]');
  const detailStatus = details.querySelector('[data-teacher-status]');
  const editor = find('[data-teacher-dialog="teacher-editor"]');
  const editorStatus = editor.querySelector('[data-teacher-status]');
  const editorBody = editor.querySelector('[data-teacher-body]');

  let search = '', roster = 'active', teachers = [], nextOffset = null, listRequest, detailRequest;
  let teacherId, detailData, section = 'students', studentSearch = '', editing, saving = false;

  async function loadList(append = false) {
    if (append && (listRequest || nextOffset == null)) return;
    listRequest?.abort();
    const controller = new AbortController();
    listRequest = controller;
    listMore.disabled = true;
    list.setAttribute('aria-busy', 'true');
    listStatus.removeAttribute('data-unavailable');
    listStatus.textContent = 'Loading teachers…';
    try {
      let offset = append ? nextOffset : 0;
      let data, matches;
      do {
        const query = new URLSearchParams({search, offset:String(offset)});
        data = await request(`${endpoint}?${query}`, {signal:controller.signal});
        if (controller.signal.aborted) return;
        matches = data.teachers.filter(teacher => teacher.active === (roster === 'active'));
        offset = data.nextOffset;
      } while (!matches.length && offset != null);
      addTeacher.disabled = false;
      teachers = append ? appendRecords(teachers, matches) : matches;
      nextOffset = offset;
      totals.hidden = false;
      totals.innerHTML = workspaceTotals(data.totals);
      list.innerHTML = teachers.length ? teacherDirectory(teachers) : search
        ? empty('No matching teachers', 'Try a teacher name, referral link, or student ID.')
        : roster === 'active' ? empty('No active teachers', 'Add a teacher or reactivate one from the inactive roster.')
          : empty('No inactive teachers', 'Teachers appear here when you remove them from the active roster.');
      listMore.hidden = nextOffset == null;
      listStatus.textContent = '';
    } catch (error) {
      if (controller.signal.aborted) return;
      const missing = endpointMissing(error);
      if (missing || [401, 403].includes(error.status)) addTeacher.disabled = true;
      if (missing && !list.hasChildNodes()) totals.hidden = true;
      listStatus.toggleAttribute('data-unavailable',missing);
      listStatus.textContent = missing ? referralUnavailable : explainError(error, 'Could not reach the referral service. Refresh to try again.');
    } finally {
      if (listRequest === controller) {
        listRequest = null;
        list.removeAttribute('aria-busy');
        listMore.disabled = false;
      }
    }
  }

  function selectRoster(value) {
    if (value === roster) return;
    roster = value;
    teachers = [];
    nextOffset = null;
    list.replaceChildren();
    listMore.hidden = true;
    root.querySelectorAll('[data-teacher-action="filter"]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.id === roster));
    });
  }

  function appendRecords(previous, current) {
    return [...new Map([...previous, ...current].map(item => [item.id, item])).values()];
  }

  function renderRecords() {
    const current = sections.find(item => item.key === section);
    detailBody.querySelectorAll('[data-teacher-action="tab"]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.section === section)));
    const searchBox = section === 'students' && (detailData.teacher.studentCount || studentSearch)
      ? searchForm('student-search', 'Search linked students', studentSearch, 'Username or student ID') : '';
    detailBody.querySelector('[data-teacher-records]').innerHTML = `${searchBox}${teacherRecords(detailData, section, studentSearch)}`;
    detailBody.querySelector('[data-teacher-action="more-records"]').hidden = detailData[current.cursor] == null;
  }

  async function loadDetails(page = null, querySearch = studentSearch) {
    detailRequest?.abort();
    const controller = new AbortController();
    detailRequest = controller;
    detailBody.setAttribute('aria-busy', 'true');
    detailStatus.textContent = 'Loading referral records…';
    const query = new URLSearchParams({studentSearch:querySearch});
    if (page) query.set(page.query, String(detailData[page.cursor]));
    const focused = document.activeElement;
    const restore = detailBody.contains(focused) && (focused.matches('input[type="search"]')
      ? 'input[type="search"]' : focused.dataset.teacherAction && `[data-teacher-action="${focused.dataset.teacherAction}"]`);
    try {
      const data = await request(`${teacherPath(teacherId)}?${query}`, {signal:controller.signal});
      if (controller.signal.aborted) return false;
      studentSearch = querySearch;
      detailData = page ? {...detailData, [page.key]:appendRecords(detailData[page.key], data[page.key]), [page.cursor]:data[page.cursor]} : data;
      if (!page) {
        details.querySelector('h2').textContent = detailData.teacher.name;
        detailBody.innerHTML = detailHeader(detailData);
      }
      renderRecords();
      if (restore && !detailBody.contains(document.activeElement)) {
        const previous = detailBody.querySelector(restore);
        (previous && !previous.hidden ? previous : detailBody.querySelector(`[data-section="${section}"]`))?.focus({preventScroll:true});
      }
      detailStatus.textContent = '';
      return true;
    } catch (error) {
      if (!controller.signal.aborted) {
        detailStatus.textContent = explainError(error, 'Could not load this teacher’s referral records.');
        if (!detailData) detailBody.innerHTML = action('Try again', 'retry');
      }
      return false;
    } finally {
      if (detailRequest === controller) {
        detailRequest = null;
        detailBody.removeAttribute('aria-busy');
      }
    }
  }

  function openDetails(id) {
    teacherId = id;
    detailData = null;
    section = 'students';
    studentSearch = '';
    details.querySelector('h2').textContent = 'Teacher details';
    detailBody.replaceChildren();
    if (!details.open) details.showModal();
    return loadDetails();
  }

  function openEditor(mode, student) {
    if (saving || (mode !== 'create' && detailRequest)) return;
    editing = {mode, student, teacher:detailData?.teacher, payoutThroughSaleId:detailData?.payoutThroughSaleId,
      requestId:mode === 'create' ? crypto.randomUUID() : null};
    const statusChange = mode === 'remove' || mode === 'reactivate';
    const labels = {create:'Add teacher', edit:'Edit teacher', remove:'Remove teacher', reactivate:'Reactivate teacher', sale:'Record sale', payout:'Record payout'};
    const submit = {create:'Create link', edit:'Save changes'};
    editor.querySelector('h2').textContent = labels[mode];
    if (statusChange) editor.setAttribute('aria-describedby', 'teacher-status-change-description');
    else if (mode === 'payout') editor.setAttribute('aria-describedby', 'teacher-payout-description');
    else editor.removeAttribute('aria-describedby');
    editorStatus.textContent = '';
    editorBody.innerHTML = `<form class="teacher-edit-form" data-teacher-form="${mode}"><fieldset>
      ${formContents(mode, editing.teacher, student)}
      <div class="teacher-form-actions">${action('Cancel', 'close')}<button class="button button-${mode === 'remove' ? 'danger' : 'primary'}" type="submit">${submit[mode] ?? labels[mode]}</button></div>
      </fieldset></form>`;
    editor.showModal();
    editorBody.querySelector(statusChange ? '[data-teacher-action="close"]' : 'input')?.focus();
  }

  async function save(form, values) {
    if (saving || !editing) return;
    const {mode, student, requestId, teacher, payoutThroughSaleId} = editing;
    const statusChange = mode === 'remove' || mode === 'reactivate';
    if (Object.entries(values).some(([key, value]) => key !== 'contactNumber' && !value)) {
      editorStatus.textContent = 'Complete all required fields.';
      return;
    }
    let rateBps;
    if (mode === 'create' || mode === 'edit') {
      if (values.contactNumber && validateAccountField('phone', values.contactNumber)) {
        editorStatus.textContent = 'Enter a valid WhatsApp number including the country code.';
        form.elements.namedItem('contactNumber').focus();
        return;
      }
      const typedRate = values.rate.replace(/\s*%$/, '').replace(',', '.');
      const rate = Number(typedRate);
      if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(typedRate) || rate > 100) {
        const input = form.elements.namedItem('rate');
        const error = editor.querySelector('#teacher-rate-error');
        error.textContent = 'Enter a commission from 0 to 100 with up to two decimal places.';
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      rateBps = Math.round(rate * 100);
    }
    const editBody = {contactNumber:values.contactNumber, name:values.name ?? teacher?.name, rateBps:rateBps ?? teacher?.rateBps,
      active:mode === 'reactivate' || (mode !== 'remove' && teacher?.active), version:teacher?.version};
    const config = {
      create:{url:endpoint, body:{name:values.name, rateBps, requestId, contactNumber:values.contactNumber}, message:'Teacher added.'},
      edit:{url:teacherPath(teacher?.id), method:'PATCH', body:editBody, message:'Teacher updated.'},
      remove:{url:teacherPath(teacher?.id), method:'PATCH', body:editBody, message:'Teacher removed from the active roster.'},
      reactivate:{url:teacherPath(teacher?.id), method:'PATCH', body:editBody, message:'Teacher returned to the active roster.'},
      sale:{url:`${teacherPath(teacher?.id)}/sales`, body:{studentId:student?.id, plan:values.plan, amountMinor:Math.round(Number(values.amount) * 100), paymentReference:values.reference}, message:'Sale recorded.'},
      payout:{url:`${teacherPath(teacher?.id)}/payouts`, body:{throughSaleId:payoutThroughSaleId, amountMinor:teacher?.owedMinor, reference:values.reference, reviewedBalance:true}, message:'Payout recorded.'},
    }[mode];
    saving = true;
    const fieldset = form.querySelector('fieldset');
    const close = editor.querySelector('[data-teacher-action="close"]');
    fieldset.disabled = close.disabled = true;
    editorStatus.textContent = mode === 'create' ? 'Creating referral link…' : 'Saving…';
    try {
      const result = await request(config.url, {method:config.method, body:config.body});
      editor.close();
      if (root.hidden) return;
      if (mode === 'create') selectRoster('active');
      void loadList();
      if (mode === 'create') {
        if (await openDetails(result.teacher.id)) detailStatus.textContent = 'Referral link created. Copy it to share with students.';
      } else if (statusChange) {
        detailData = {...detailData, teacher:result.teacher};
        details.querySelector('h2').textContent = result.teacher.name;
        detailBody.innerHTML = detailHeader(detailData);
        renderRecords();
        detailStatus.textContent = result.teacher.active === editBody.active
          ? config.message : 'Another session changed the teacher’s status.';
        detailBody.querySelector('[data-teacher-action="edit"]').focus({preventScroll:true});
      } else {
        if (mode === 'sale') section = 'sales';
        if (mode === 'payout') section = 'payouts';
        if (await loadDetails()) detailStatus.textContent = config.message;
        else if (mode === 'payout' && details.open) {
          detailStatus.textContent = 'Payout recorded. Refresh the balance to see the updated records.';
          detailBody.innerHTML = action('Refresh balance', 'retry');
        }
      }
    } catch (error) {
      const conflict = {
        create:'This request has already been used. Close the form and refresh the directory to check the result.',
        edit:'The teacher was updated in another session. Close this form and reopen the teacher before editing.',
        remove:'The teacher was updated in another session. Close this form and reopen the teacher before removing them.',
        reactivate:'The teacher was updated in another session. Close this form and reopen the teacher before reactivating them.',
        sale:'This payment reference is already in use. Check the sales ledger or enter the correct reference.',
        payout:'The balance changed or this reference is already in use. Review the updated balance and payout history.',
      }[mode];
      const missing = mode === 'create' && endpointMissing(error);
      if (missing) addTeacher.disabled = true;
      editorStatus.textContent = missing ? referralUnavailable : explainError(error,
        mode === 'create' ? 'The referral service did not confirm the link. Your details are still here. Try again.'
          : mode === 'payout' ? 'Could not confirm the payout record. Try again with the same transfer reference.'
            : 'Could not confirm the save. Try again with the same details.', conflict);
      if (mode === 'payout' && error.status === 409) {
        form.querySelector('[type="submit"]').disabled = true;
        form.querySelector('[data-teacher-action="close"]').textContent = 'Back to balance';
        section = 'payouts';
        if (!root.hidden) {
          void loadList();
          if (!await loadDetails() && details.open) detailBody.innerHTML = action('Refresh balance', 'retry');
        }
      }
    } finally {
      saving = false;
      fieldset.disabled = close.disabled = false;
    }
  }

  root.addEventListener('click', async event => {
    const button = event.target.closest('[data-teacher-action]');
    if (!button) return;
    const {teacherAction, id} = button.dataset;
    if (teacherAction === 'refresh') void loadList();
    if (teacherAction === 'filter' && id !== roster) {
      selectRoster(id);
      void loadList();
    }
    if (teacherAction === 'more') void loadList(true);
    if (teacherAction === 'open') openDetails(id);
    if (teacherAction === 'retry') void loadDetails();
    if (teacherAction === 'close' && !saving) button.closest('dialog').close();
    if (['create', 'edit', 'remove', 'reactivate', 'payout'].includes(teacherAction)) openEditor(teacherAction);
    if (teacherAction === 'sale') {
      const student = detailData.students.find(item => String(item.id) === id);
      if (student) openEditor('sale', student);
    }
    if (teacherAction === 'tab') {
      section = button.dataset.section;
      renderRecords();
    }
    if (teacherAction === 'more-records' && !detailRequest) void loadDetails(sections.find(item => item.key === section));
    if (teacherAction === 'copy') {
      const field = detailBody.querySelector('[data-referral-link]');
      try {
        await navigator.clipboard.writeText(field.value);
        detailStatus.textContent = 'Referral link copied.';
      } catch {
        field.focus();
        field.select();
        detailStatus.textContent = 'The link is selected. Copy it from the field.';
      }
    }
  });

  root.addEventListener('submit', event => {
    const form = event.target.closest('[data-teacher-form]');
    if (!form) return;
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(form)].map(([key,value]) => [key, String(value).trim()]));
    if (form.dataset.teacherForm === 'search') {
      if (search !== values.search) {
        nextOffset = null;
        listMore.hidden = true;
      }
      search = values.search;
      void loadList();
    } else if (form.dataset.teacherForm === 'student-search') {
      void loadDetails(null, values.search);
    } else void save(form, values);
  });

  editor.addEventListener('input', event => {
    if (event.target.id !== 'teacher-rate') return;
    event.target.removeAttribute('aria-invalid');
    editor.querySelector('#teacher-rate-error').hidden = true;
  });

  details.addEventListener('close', () => {
    if (details.open) return;
    detailRequest?.abort();
    if (!root.hidden && document.activeElement === document.body) {
      find('[data-teacher-action="filter"][aria-pressed="true"]').focus({preventScroll:true});
    }
  });
  editor.addEventListener('cancel', event => { if (saving) event.preventDefault(); });

  return {
    show() { root.hidden = false; void loadList(); },
    hide() { root.hidden = true; listRequest?.abort(); detailRequest?.abort(); editor.close(); details.close(); },
  };
}
