import { escapeHtml as esc } from "../lib/dom.js";
import { formatIls, icon, number, studentRow, studentDetail } from './student-dashboard-view.js';
import { superPriceIls } from '../domain/super-prices.js';
import { mountStudentReports } from './student-dashboard-reports.js';
import { createTeacherWorkspace } from './student-dashboard-teachers.js';

import { mountPaymentAgentAccess } from './student-dashboard-agent-access.js';
import { mountPayments } from './student-dashboard-payments.js';

const adminLiquidGlass = false;

document.querySelectorAll('[data-icon]').forEach(element => { element.innerHTML = icon(element.dataset.icon); });

const list = document.querySelector('#students'), status = document.querySelector('#status');
const loadMore = document.querySelector('#load-more'), loadStatus = document.querySelector('#load-status');
const dialog = document.querySelector('#student-detail'), detail = document.querySelector('#detail-content');
const filters = [...document.querySelectorAll('[data-filter]')];
const sections = {
  students: {panel:document.querySelector('#student-workspace'), title:'Students', description:'Find students, review progress, and manage access.'},
  payments: {panel:document.querySelector('#payments-panel'), title:'Payments', description:'Review subscription requests, confirm transfers, and grant access.'},
  teachers: {panel:document.querySelector('#teachers-panel'), title:'Teachers', description:'Manage referral links, commissions, and payouts.'},
  reports: {panel:document.querySelector('#reports-panel'), title:'Question reports', description:'Review questions flagged by students.'},
};
const pageButtons = [...document.querySelectorAll('[data-dashboard-page]')];
const preview = document.querySelector('#student-preview');
const openPreview = document.querySelector('#open-preview');
const listFooter = document.querySelector('#student-list-footer');
let totalsRequest, detailTrigger;
let nextOffset = 0, search = '', filter = 'all', listRequest, detailRequest, activeStudent, saving = false;
let loadedStudents = [], loading = false, hasMore = false, detailStudentId;
let dashboardPage = 'students';
let leavingDashboard = false;
const scrollObserver = new IntersectionObserver(entries => {
  if (dashboardPage === 'students' && entries.some(entry => entry.isIntersecting) && hasMore && !loading) void loadStudents({append:true});
}, {rootMargin:'0px 0px 400px 0px'});
async function request(url, {signal, body, method = body === undefined ? 'GET' : 'POST'} = {}) {
  // Older iPhones do not support AbortSignal.any/timeout. Keep cancellation and
  // the full response-body deadline without depending on either static helper.
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, {once:true});
  if (signal?.aborted) cancel();
  const timeout = setTimeout(cancel,20000);
  try {
    const response = await fetch(url, {method, signal:controller.signal, cache:'no-store',
      ...(body === undefined ? {} : {headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})});
    if (!controller.signal.aborted && !leavingDashboard && (response.status === 401 || (method === 'GET' && response.status === 403))) {
      leavingDashboard = true;
      document.documentElement.style.display = 'none';
      location.replace('/?flow=sign-in');
    }
    let data;
    try { data = await response.json(); } catch { throw Object.assign(new Error('The response could not be read. Try refreshing.'), {status:response.status}); }
    if (!response.ok) {
      const message = typeof data?.error === 'string' && !/[\u0600-\u06ff]/u.test(data.error) ? data.error : {
        400:'Check the information and try again.',
        401:'Your session has ended. Sign in to continue.',
        403:'Only the app owner can access this workspace.',
        404:'The requested record is unavailable.',
        409:'This record changed. Refresh it and try again.',
        429:'Please wait a moment and try again.',
      }[response.status];
      throw Object.assign(new Error(message || 'The request failed. Try again.'), {status:response.status});
    }
    return data;
  } finally {clearTimeout(timeout);signal?.removeEventListener('abort',cancel);}
}

const agentAccess = mountPaymentAgentAccess(document.querySelector('#payment-agent-access'), request);
const reports = mountStudentReports({request});
const payments = mountPayments(sections.payments.panel,{request});
const teachers = createTeacherWorkspace(sections.teachers.panel, {request});
if (adminLiquidGlass) {
  document.body.dataset.adminGlass = '';
  void import('./admin-liquid-glass.js').then(({mountAdminLiquidGlass}) => mountAdminLiquidGlass());
}

function showTotal(type, total) {
  if (Number.isSafeInteger(total) && total >= 0) {
    document.querySelector(`[data-student-total="${type}"]`).textContent = number(total);
  }
}

async function refreshTotals() {
  totalsRequest?.abort();
  const controller = new AbortController();
  totalsRequest = controller;
  const types = filters.map(button => button.dataset.filter).filter(type => search || type !== filter);
  await Promise.allSettled(types.map(async type => {
    const data = await request(`/api/owner/students?${new URLSearchParams({filter:type,offset:'0'})}`, {signal:controller.signal});
    if (!controller.signal.aborted) showTotal(type,data.total);
  }));
}

function selectDashboardPage(page) {
  if (dashboardPage === page) return;
  dashboardPage = page;
  if (page !== 'students') agentAccess.close();
  Object.entries(sections).forEach(([name, section]) => { section.panel.hidden = name !== page; });
  pageButtons.forEach(button => {
    if (button.dataset.dashboardPage === page) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  document.querySelector('#page-title').textContent = sections[page].title;
  document.querySelector('#page-description').textContent = sections[page].description;
  openPreview.hidden = page !== 'students';
  if (page === 'reports') reports.open(); else reports.cancel();
  if (page === 'payments') payments.show(); else payments.hide();
  if (page === 'teachers') teachers.show(); else teachers.hide();
  if (page === 'students' && hasMore) scrollObserver.observe(loadMore);
  else scrollObserver.disconnect();
  window.scrollTo(0, 0);
}

function pageFromUrl() {
  const page = new URLSearchParams(location.search).get('tab');
  return pageButtons.some(button => !button.hidden && button.dataset.dashboardPage === page) ? page : 'students';
}

function renderStudents(students, append = false) {
  if (append && !students.length) return;
  if (!students.length) {
    list.innerHTML = `<div class="empty-state">${icon('users')}<h3>${search ? 'No matching students' : 'No students in this view'}</h3><p>${search ? 'Try a different name or phone number.' : 'Students appear here when their account matches the selected status.'}</p></div>`;
    return;
  }
  const rows = students.map(studentRow).join('');
  if (append) list.querySelector('[role="list"]').insertAdjacentHTML('beforeend',rows);
  else list.innerHTML = `<div class="list-head" aria-hidden="true"><span>Student</span><span>Curriculum</span><span>Subscription</span><span>Learning activity</span><span>Actions</span></div><div role="list" aria-label="Student accounts">${rows}</div>`;
}

async function loadStudents({append = false} = {}) {
  if (append && (loading || !hasMore)) return;
  listRequest?.abort();
  const controller = new AbortController(); listRequest = controller;
  loading = true;
  scrollObserver.disconnect();
  loadMore.disabled = true;
  loadStatus.textContent = append ? 'Loading more students…' : '';
  if (!append) { status.textContent = 'Loading students…'; list.setAttribute('aria-busy', 'true'); }
  try {
    const students = append ? loadedStudents.slice() : [];
    const seen = new Set(students.map(student => student.id));
    const targetCount = append ? students.length + 50 : Math.max(50, loadedStudents.length);
    let cursor = append ? nextOffset : 0, data, more;
    do {
      data = await request(`/api/owner/students?${new URLSearchParams({search, filter, offset:String(cursor)})}`, {signal:controller.signal});
      if (controller.signal.aborted) return;
      for (const student of data.students) {
        if (!seen.has(student.id)) { students.push(student); seen.add(student.id); }
      }
      cursor += data.students.length;
      more = data.students.length > 0 && cursor < data.total;
    } while (more && students.length < targetCount);
    if (controller.signal.aborted) return;
    renderStudents(append ? students.slice(loadedStudents.length) : students, append);
    loadedStudents = students; nextOffset = cursor; hasMore = more;
    document.querySelector('#student-count').textContent = number(data.total);
    if (!search) showTotal(filter,data.total);
    listFooter.hidden = !data.total;
    status.textContent = data.total ? '' : search ? 'No students match your search.' : 'No students match the selected status.';
    document.querySelector('#loaded-count').textContent = data.total ? `Showing ${number(students.length)} of ${number(data.total)}` : '';
    loadStatus.textContent = '';
    loadMore.hidden = !hasMore;
    loadMore.textContent = 'Load more';
    if (hasMore && dashboardPage === 'students') scrollObserver.observe(loadMore);
  } catch (error) {
    if (!controller.signal.aborted) {
      if (append) {
        loadStatus.textContent = 'Could not load more students. Try again.';
        loadMore.textContent = 'Retry';
        return;
      }
      document.querySelector('#student-count').textContent = '—';
      document.querySelector('#loaded-count').textContent = '';
      loadMore.hidden = true; listFooter.hidden = true; hasMore = false;
      status.textContent = error.message;
      list.innerHTML = `<div class="empty-state">${icon('shield')}<h3>Could not load the student directory</h3><p>${error.status === 401 ? 'Sign in with the owner account to continue.' : error.status === 403 ? 'Only the app owner can access this workspace.' : 'Check your connection and refresh the directory.'}</p>${error.status === 401 ? '<a class="button button-soft" href="/?flow=sign-in">Sign in</a>' : ''}</div>`;
    }
  } finally {
    if (listRequest === controller) { list.removeAttribute('aria-busy'); loading = false; loadMore.disabled = false; }
  }
}

function selectDetailTab(name, focus = false) {
  detail.querySelectorAll('[data-detail-tab]').forEach(button => {
    const selected = button.dataset.detailTab === name;
    button.setAttribute('aria-selected',String(selected));button.tabIndex = selected ? 0 : -1;
    detail.querySelector(`#panel-${button.dataset.detailTab}`).hidden = !selected;
    if (selected && focus) button.focus();
  });
}

function renderDetail(student, tab = 'overview') {
  detail.innerHTML = studentDetail(student);
  updateBilling();
  selectDetailTab(tab);
}

function paymentAmount(input) {
  return /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(input.value) && Number(input.value) > 0
    ? Math.round(Number(input.value) * 100) : null;
}

function updateBilling({price = false, duration = false} = {}) {
  const billing = activeStudent?.subscriptionBilling;
  const mode = detail.querySelector('[data-payment-mode]');
  if (!billing || !mode) return;
  const amount = detail.querySelector('[name="amountIls"]');
  if (duration && !mode.dataset.edited) {
    mode.value = detail.querySelector('#subscription-duration').value === 'keep' ? 'access-only' : 'paid';
  }
  if (price && !amount.dataset.edited) {
    const selected = detail.querySelector('[name="subscriptionScope"]:checked')?.value === 'selected';
    const subjects = selected ? [...detail.querySelectorAll('[name="subscriptionSubjects"]:checked')] : null;
    amount.value = superPriceIls(subjects).toFixed(2);
  }
  const paid = mode.value === 'paid';
  amount.closest('label').hidden = amount.disabled = !paid;
  amount.required = paid;
  const billedAmount = paymentAmount(amount);
  const teacher = billing.teacher;
  const summary = detail.querySelector('[data-payment-summary]');
  summary.textContent = !paid ? 'No new payment or teacher commission will be recorded.'
    : !teacher ? 'This payment has no teacher commission.'
    : billedAmount == null ? 'Enter the amount received to preview the commission.'
    : `${formatIls(Math.round(billedAmount * teacher.rateBps / 10000))} will be added to the teacher’s balance.`;
}

function updateScope() {
  const selected = detail.querySelector('[name="subscriptionScope"]:checked')?.value === 'selected';
  detail.querySelector('.subject-picker').hidden = !selected;
  const count = detail.querySelectorAll('[name="subscriptionSubjects"]:checked').length;
  detail.querySelector('[data-scope-summary]').textContent = selected ? `${number(count)} subjects selected` : 'Super covers all subjects.';
  updateBilling({price:true});
}

async function showStudent(id, tab = 'overview') {
  detailRequest?.abort();
  const controller = new AbortController(); detailRequest = controller; activeStudent = null; detailStudentId = id;
  detail.innerHTML = '<h2 id="detail-title">Student profile</h2><p role="status">Loading profile…</p>';
  if (!dialog.open) dialog.showModal();
  try {
    const student = await request(`/api/owner/students/${encodeURIComponent(id)}`, {signal:controller.signal});
    if (controller.signal.aborted) return;
    activeStudent = student;
    renderDetail(student,tab);
    if (!dialog.contains(document.activeElement)) document.querySelector('#close-detail').focus({preventScroll:true});
  } catch (error) {
    if (!controller.signal.aborted) detail.innerHTML = `<h2 id="detail-title">Student profile</h2><p role="alert">${esc(error.message)}</p><button type="button" class="button button-outline" data-retry-id="${esc(id)}">Retry</button>`;
  }
}

async function changeAccount(change) {
  if (saving || !activeStudent) return;
  const student = activeStudent;
  const controls = detail.querySelector('#account-controls');
  const actionStatus = detail.querySelector('#action-status');
  saving = true; controls.disabled = true;
  document.querySelector('#close-detail').disabled = true;
  actionStatus.textContent = 'Saving changes…';
  try {
    const billingAction = ['remove-referral','grant','offline-exception'].includes(change.action);
    const result = await request(`/api/owner/students/${encodeURIComponent(student.id)}${billingAction ? '/subscription' : ''}`,
      {body:{...change, version:student.version}});
    if (change.action === 'delete') {
      dialog.close();
      await loadStudents();
      status.textContent = result.cleanupPending ? 'Account deleted. Progress data removal is pending.' : 'Student account deleted.';
    } else if (change.action === 'remove-referral') {
      student.subscriptionBilling = result;
      detail.querySelector('[data-referral-value]').textContent = 'No teacher linked.';
      detail.querySelector('[data-account-action="remove-referral"]').remove();
      detail.querySelector('#account-confirmation').hidden = true;
      controls.disabled = false;
      updateBilling();
      detail.querySelector('[data-payment-mode]').focus();
      actionStatus.textContent = 'Teacher removed. Previous sales and payouts remain in the ledger.';
    } else {
      await showStudent(student.id,'subscription');
      const message = detail.querySelector('#action-status');
      if (message) message.textContent = billingAction && result.payment === 'paid'
        ? `Payment of ${formatIls(result.amountMinor)} recorded.${result.commissionMinor > 0 ? ` Teacher commission ${formatIls(result.commissionMinor)} added.` : ''}`
        : billingAction && result.payment === 'free' ? 'Complimentary access granted.' : 'Changes saved.';
      void loadStudents();
    }
    void refreshTotals();
  } catch (error) {
    actionStatus.textContent = error.message;
    // A timeout can happen after the server accepted a write. Require a fresh
    // version before another action rather than replaying an uncertain change.
    detail.querySelector('[data-reload-student]').hidden = false;
    if (!error.status || error.status === 409 || error.status >= 500) {
      actionStatus.textContent += ' Refresh the profile before making another change.';
    } else controls.disabled = false;
  } finally { saving = false; document.querySelector('#close-detail').disabled = false; }
}

function confirmAction(action) {
  if (action === 'remove-referral' && !activeStudent?.subscriptionBilling?.teacher) return;
  const labels = {revoke:['End this subscription?', 'The student will move to the free plan and keep their progress.', 'End subscription'], suspend:['Suspend access?', 'The student’s progress stays saved while access is suspended.', 'Suspend access'], restore:['Restore access?', 'The student will be able to sign in again.', 'Restore access'], delete:['Permanently delete this account?', `This permanently deletes ${activeStudent.username}’s account and learning progress.`, 'Delete account']};
  labels['remove-referral'] = ['Remove this teacher referral?', 'Future grants for this student will carry no teacher commission. Previous sales and payouts stay in the ledger.', 'Remove teacher'];
  const [title, copy, label] = labels[action];
  const panel = detail.querySelector('#account-confirmation');
  panel.hidden = false;
  panel.innerHTML = `<h4 id="confirmation-title">${icon(action === 'delete' ? 'alert' : 'shield')}${title}</h4><p>${esc(copy)}</p><div class="account-actions"><button type="button" class="button ${action === 'delete' ? 'button-danger' : 'button-primary'}" data-confirm-action="${action}">${label}</button><button type="button" class="button button-outline" data-cancel-action>Cancel</button></div>`;
  panel.querySelector('[data-cancel-action]').focus();
  panel.scrollIntoView({block:'nearest'});
}

document.querySelector('#student-search').addEventListener('submit', event => {
  event.preventDefault(); search = document.querySelector('#search').value.trim(); loadedStudents = []; void loadStudents();
});
document.querySelector('#search').addEventListener('search', event => {
  if (!event.target.value) { search = ''; loadedStudents = []; void loadStudents(); }
});
filters.forEach(button => button.addEventListener('click', () => {
  filter = button.dataset.filter;
  loadedStudents = [];
  filters.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  void loadStudents();
}));
pageButtons.forEach(button => button.addEventListener('click', () => {
  const page = button.dataset.dashboardPage;
  if (page === dashboardPage) return;
  const url = new URL(location.href);
  if (page === 'students') url.searchParams.delete('tab');
  else url.searchParams.set('tab',page);
  history.pushState(null,'',url);
  selectDashboardPage(page);
}));
window.addEventListener('popstate', () => selectDashboardPage(pageFromUrl()));
selectDashboardPage(pageFromUrl());
openPreview.addEventListener('click', () => preview.showModal());
document.querySelector('#close-preview').addEventListener('click', () => preview.close());
document.querySelector('#refresh').addEventListener('click', () => { void loadStudents(); void refreshTotals(); });
loadMore.addEventListener('click', () => void loadStudents({append:true}));
list.addEventListener('click', event => {
  const button = event.target.closest('[data-student-id]');
  if (button) {
    detailTrigger = button;
    void showStudent(button.dataset.studentId,button.dataset.studentTab);
  }
});
detail.addEventListener('change', event => {
  if (event.target.name === 'subscriptionScope' || event.target.name === 'subscriptionSubjects') updateScope();
  if (event.target.name === 'payment') { event.target.dataset.edited = 'true'; updateBilling(); }
  if (event.target.id !== 'subscription-duration') return;
  const expiry = detail.querySelector('#subscription-expiry');
  const custom = event.target.value === 'custom';
  detail.querySelector('[data-expiry-field]').hidden = !custom;
  expiry.required = custom;
  updateBilling({duration:true});
});
detail.addEventListener('input', event => {
  if (event.target.name !== 'amountIls') return;
  event.target.dataset.edited = event.target.value ? 'true' : '';
  updateBilling();
});
detail.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || saving) return;
  if (button.dataset.detailTab) selectDetailTab(button.dataset.detailTab);
  else if (button.dataset.retryId) void showStudent(button.dataset.retryId);
  else if (button.hasAttribute('data-reload-student') && activeStudent) void showStudent(activeStudent.id,'subscription');
  else if (button.hasAttribute('data-offline-exception') && activeStudent) void changeAccount({action:'offline-exception',enabled:!activeStudent.subscriptionBilling?.offlineReconnectExempt});
  else if (button.dataset.accountAction) confirmAction(button.dataset.accountAction);
  else if (button.dataset.confirmAction) {
    const action = button.dataset.confirmAction;
    const change = {action};
    if (action === 'delete') change.confirmUsername = activeStudent.username;
    if (action === 'remove-referral') change.teacherId = activeStudent.subscriptionBilling.teacher.id;
    void changeAccount(change);
  }
  else if (button.hasAttribute('data-cancel-action')) {
    detail.querySelector('#account-confirmation').hidden = true;
    detail.querySelector('[data-account-action]')?.focus();
  }
});
detail.addEventListener('submit', event => {
  event.preventDefault();
  if (saving || !activeStudent) return;
  const values = new FormData(event.target);
  if (event.target.id === 'subscription-form') {
    if (!activeStudent.subscriptionBilling) return;
    const duration = values.get('duration');
    const selected = values.get('subscriptionScope') === 'selected';
    const subscriptionSubjects = selected ? values.getAll('subscriptionSubjects') : null;
    if (selected && !subscriptionSubjects.length) {
      detail.querySelector('#action-status').textContent = 'Select at least one subject.';
      detail.querySelector('[name="subscriptionSubjects"]').focus();return;
    }
    const change = {action:'grant',duration,subscriptionSubjects};
    if (duration === 'custom') change.expiresAt = new Date(`${values.get('expiresAt')}T23:59:59`).toISOString();
    const form = event.target;
    const payment = values.get('payment');
    const amount = form.elements.namedItem('amountIls');
    const amountMinor = payment === 'paid' ? paymentAmount(amount) : 0;
    if (amountMinor == null) {
      detail.querySelector('#action-status').textContent = 'Enter the amount received using up to two decimal places.';
      amount.focus(); return;
    }
    form.dataset.grantRequestId ||= crypto.randomUUID();
    const teacher = activeStudent.subscriptionBilling.teacher;
    Object.assign(change,{payment,amountMinor,requestId:form.dataset.grantRequestId,
      teacherId:teacher?.id ?? null, teacherRateBps:teacher?.rateBps ?? null});
    void changeAccount(change);
  }
});

detail.addEventListener('keydown', event => {
  const tab = event.target.closest('[data-detail-tab]');
  if (!tab || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
  event.preventDefault();
  const tabs = [...detail.querySelectorAll('[data-detail-tab]')];
  const index = tabs.indexOf(tab);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length-1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  selectDetailTab(tabs[next].dataset.detailTab,true);
});
document.querySelector('#close-detail').addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  detailRequest?.abort(); activeStudent = null; detail.replaceChildren();
  const trigger = detailTrigger?.isConnected ? detailTrigger
    : list.querySelector(`[data-student-id="${CSS.escape(detailStudentId || '')}"]`);
  (trigger || document.querySelector('#refresh')).focus({preventScroll:true});
});
window.addEventListener('pagehide', () => { agentAccess.close(); listRequest?.abort(); detailRequest?.abort(); totalsRequest?.abort(); reports.cancel(); teachers.hide(); scrollObserver.disconnect(); });
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !saving) {if (dashboardPage === 'reports') void reports.load(); else if (dashboardPage === 'students') void loadStudents();} });
void loadStudents();
void refreshTotals();
