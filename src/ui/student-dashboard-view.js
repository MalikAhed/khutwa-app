import { escapeHtml as esc } from '../lib/dom.js';
import { COURSE_SUBJECTS, getCourseSubjects } from '../data/course.js';
import { getSubjectRoadmapLesson } from '../data/subject-roadmaps.js';
import { superPriceIls } from '../domain/super-prices.js';

const paths = {
  brand:'<path d="M4 18h5v-5h5V8h6"/><circle cx="20" cy="8" r="2"/>',
  teacher:'<path d="M4 12V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-5M13 8h4m-3 3h3"/><circle cx="8" cy="13" r="2.5"/><path d="M3 21a5 5 0 0 1 10 0"/>',
  external:'<path d="M13 4h7v7m0-7-9 9m8 1v6H4V5h6"/>',
  flag:'<path d="M5 21V4m0 1h13l-2.5 4 2.5 4H5"/>',
  users:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-1a4.5 4.5 0 0 1 4.5-4.5h3A4.5 4.5 0 0 1 15 19v1m5.8 0v-1.3a4.2 4.2 0 0 0-3.3-4.1M15.5 5.1a3 3 0 0 1 0 5.8"/>',
  card:'<rect x="2" y="4" width="20" height="16" rx="3"/><path d="M2 10h20M6 16h4"/>',
  book:'<path d="M12 5v16M3 3c4-1 6 0 9 2 3-2 5-3 9-2v16c-4-1-6 0-9 2-3-2-5-3-9-2Z"/>',
  shield:'<path d="m12 3-9 4v6c0 5 9 9 9 9s9-4 9-9V7Z"/><path d="m8 12 3 3 5-5"/>',
  home:'<path d="m3.5 10 7.3-6.1a1.9 1.9 0 0 1 2.4 0l7.3 6.1v9a1 1 0 0 1-1 1h-5v-6h-5v6h-5a1 1 0 0 1-1-1Z"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.1 15.1 4.4 4.4"/>',
  refresh:'<path d="M20 5v4.5h-4.5M4 19v-4.5h4.5M4.7 9a7.8 7.8 0 0 1 13.5-3.1L20 9.5M4 14.5l1.8 3.6A7.8 7.8 0 0 0 19.3 15"/>',
  arrow:'<path d="M5 12h14m-6-6 6 6-6 6"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 11h18m-13 5h2m4 0h2"/>',
  close:'<path d="m6.5 6.5 11 11m0-11-11 11"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  chart:'<path d="M4 4v15a1 1 0 0 0 1 1h15m-12-5 3.5-4 3 2 4.5-6"/>',
  trophy:'<path d="M8 3h8v7a4 4 0 0 1-8 0ZM8 5H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4m-4 2v6m-4 0h8"/>',
  pause:'<circle cx="12" cy="12" r="9"/><path d="M9 8v8m6-8v8"/>',
  trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  alert:'<path d="m12 3 10 18H2ZM12 9v4m0 4h.01"/>',
  phone:'<path d="M8 3H4v4c0 7 6 13 13 13h4v-4l-5-2-2 2-6-6 2-2Z"/>',
  math:'<path d="M4 7h6M7 4v6m7-5 6 6m0-6-6 6M4 17h6m4-2h6m-6 4h6"/>',
  atom:'<ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(45 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(-45 12 12)"/><circle cx="12" cy="12" r="1"/>',
  flask:'<path d="M9 3h6M10 3v7L4 19a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3M7 15h10"/>',
  leaf:'<path d="M20 3C8 2 3 7 4 13a6 6 0 0 0 9 5c6-3 7-9 7-15ZM3 21 15 9m-7 7v-5m4 1h5"/>',
  monitor:'<rect x="3" y="3" width="18" height="14" rx="2"/><path d="M8 21h8m-4-4v4M3 13h18"/>',
  eye:'<path d="M2.5 12s3.7-5.5 9.5-5.5 9.5 5.5 9.5 5.5-3.7 5.5-9.5 5.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.25"/>',
  person:'<circle cx="12" cy="7.5" r="3.25"/><path d="M4.5 20v-1a5 5 0 0 1 5-5h5a5 5 0 0 1 5 5v1"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  language:'<path d="M3 5h11M8 3v2m4 0c-1 6-4 9-9 11m2-8c1 3 4 6 7 7m2 6 4-11 4 11m-6-4h4"/>',
  pen:'<path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-4-4L5 15Zm1-5 4 4"/>',
  mosque:'<path d="M6 21V11h12v10M4 11h16M8 11c-3-4 4-5 4-9 0 4 7 5 4 9M10 21v-4a2 2 0 0 1 4 0v4M2 21V7m20 14V7M1 7h2m18 0h2"/>',
};
const subjectIcons = {mathematics:'math','mathematics-2':'math',physics:'atom',chemistry:'flask',biology:'leaf',ict:'monitor',english:'language',arabic:'pen','islamic-education':'mosque'};
export const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name] || paths.book}</svg>`;
const numberFormat = new Intl.NumberFormat('en');
export const number = value => numberFormat.format(Number(value) || 0);
export const date = (value, empty = '—') => {
  if (!value) return empty;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleDateString('en', {year:'numeric',month:'short',day:'numeric'});
};
const subjectNames = {
  mathematics:'Mathematics', 'mathematics-2':'Mathematics 2', math:'Mathematics', 'math-2':'Mathematics 2',
  physics:'Physics', chemistry:'Chemistry', biology:'Biology', ict:'Information Technology',
  'information-technology':'Information Technology', english:'English', 'english-reading-plus':'English (Additional Reading)',
  arabic:'Arabic', 'arabic-1':'Arabic 1', 'arabic-2':'Arabic 2', 'islamic-education':'Islamic Education',
  'christian-education':'Christian Education', history:'History', geography:'Geography', 'scientific-culture':'Scientific Culture',
};
export function subjectName(id) {
  if (id === 'mathematics' || id === 'outside-gaza-scientific-math') return 'Mathematics 1';
  const slug = id.replace(/^(?:adabi-|outside-gaza-(?:scientific|literary)-)/u, '');
  return subjectNames[slug] || COURSE_SUBJECTS.find(subject => subject.id === id)?.name || id;
}
const pathLabel = student => student.path === 'scientific' ? 'Scientific track' : 'Literary track';
const curriculumLabel = student => student.curriculum === 'gaza' ? 'Gaza' : 'Full Palestinian';
export const suspended = student => student.accessDisabled || student.accountType === 'banned';
export const subscribed = student => student.accountType === 'subscribed';
const expired = student => !subscribed(student) && student.subscriptionType === 'subscribed';
const badge = student => `<span class="account-badge ${suspended(student) ? 'badge-suspended' : subscribed(student) ? 'badge-subscribed' : 'badge-free'}">${icon(suspended(student) ? 'pause' : subscribed(student) ? 'check' : 'book')}${suspended(student) ? 'Suspended' : subscribed(student) ? 'Super' : expired(student) ? 'Expired' : 'Free'}</span>`;
const avatar = student => `<span class="student-avatar tone-${Number(student.id) % 5}" aria-hidden="true">${esc(Array.from(student.username || '?')[0].toLocaleLowerCase())}</span>`;
const scopeLabel = student => student.subscriptionSubjects == null ? 'All subjects' : student.subscriptionSubjects.map(subjectName).join(', ');

function studentPreviewLink(student) {
  const href = `/?${new URLSearchParams({'student-preview':'student', 'student-id':String(student.id)})}`;
  return `<a class="button button-preview student-view-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer"
    aria-label="View as student: ${esc(student.username)} (opens in a new tab)">${icon('eye')}<span>View as student</span></a>`;
}

export function studentRow(student) {
  const expiryIn = Date.parse(student.subscriptionExpiresAt) - Date.now();
  const expiresSoon = subscribed(student) && expiryIn > 0 && expiryIn <= 7 * 86400000;
  const activity = Object.hasOwn(student,'lastActivity') ? date(student.lastActivity,'No activity yet') : date(student.createdAt);
  return `<article class="student" role="listitem">
    <div class="student-person">${avatar(student)}<div><h2><bdi>${esc(student.username)}</bdi></h2><p><bdi>${esc(student.phone || 'No phone number')}</bdi></p></div></div>
    <div class="student-course"><span class="cell-primary">${curriculumLabel(student)}</span><span class="cell-secondary">${pathLabel(student)}</span></div>
    <div class="student-plan">${badge(student)}${hasPlan(student) ? `<span class="cell-secondary">${esc(scopeLabel(student))}</span>` : ''}${student.subscriptionExpiresAt ? `<span class="cell-secondary${expiresSoon ? ' expiry-soon' : ''}">${student.subscriptionPeriods ? 'Next change' : 'Expires'} ${date(student.subscriptionExpiresAt)}</span>` : ''}</div>
    <div class="student-date"><span class="cell-primary">${activity}</span><span class="cell-secondary">${Number.isSafeInteger(student.questionsSolved) ? `${number(student.questionsSolved)} correct` : Object.hasOwn(student,'lastActivity') ? 'Last active' : 'Joined'}</span></div>
    <div class="student-actions">
      <button type="button" class="button button-outline" data-student-id="${esc(student.id)}" aria-label="Open ${esc(student.username)}’s profile">${icon('person')}<span>Profile</span></button>
      ${suspended(student) ? '' : studentPreviewLink(student)}
      <button type="button" class="icon-button student-progress-action" data-student-id="${esc(student.id)}" data-student-tab="progress" aria-label="View ${esc(student.username)}’s learning progress" title="Learning progress">${icon('chart')}</button>
    </div>
  </article>`;
}

const ils = new Intl.NumberFormat('en-IL', {
  style:'currency',currency:'ILS',minimumFractionDigits:2,
});
export const formatIls = amountMinor => ils.format(amountMinor / 100);

function billingControls(billing, subjects, keepExpiry) {
  if (!billing) return '';
  const {teacher,lastGrant,lastManualPayment} = billing;
  return `<section class="subscription-billing" aria-label="Payment and referral">
    <div class="subscription-referral"><div><strong>Referred by</strong>
      <p data-referral-value>${teacher ? `<bdi>${esc(teacher.name)}</bdi> · ${teacher.rateBps / 100}% commission` : 'No teacher linked'}.</p></div>
      ${teacher ? '<button class="button button-outline" type="button" data-account-action="remove-referral">Remove teacher</button>' : ''}</div>
    <div class="subscription-fields">
      <label>Payment<select name="payment" data-payment-mode><option value="paid">Paid</option><option value="free">Free / complimentary</option><option value="access-only" ${keepExpiry ? 'selected' : ''}>Access only · no new payment</option></select></label>
      <label data-payment-amount ${keepExpiry ? 'hidden' : ''}>Amount received (ILS)<input name="amountIls" type="number" inputmode="decimal" min="0.01" max="1000000" step="0.01" value="${superPriceIls(subjects).toFixed(2)}" ${keepExpiry ? 'disabled' : 'required'}></label>
    </div>
    <p class="field-help" data-payment-summary role="status"></p>
    ${lastManualPayment ? `<p class="field-help">Manual payment recorded on ${date(lastManualPayment.recordedAt)} · ${formatIls(lastManualPayment.amountMinor)} · Ref. <bdi>${esc(lastManualPayment.reference)}</bdi>. Choose Access only if you’re granting access for this payment.</p>` : ''}
    ${lastGrant ? `<p class="field-help">Last grant ${date(lastGrant.recordedAt)} · ${lastGrant.payment === 'paid' ? `Paid ${formatIls(lastGrant.amountMinor)}` : lastGrant.payment === 'free' ? 'Complimentary' : 'Access only'}.</p>` : ''}
  </section>`;
}

function accountControls(student) {
  if (!Number.isSafeInteger(student.version)) return '<p class="notice">Subscription management is available through the connected account service.</p>';
  const hasSubscription = subscribed(student) || student.subscriptionType === 'subscribed';
  const selected = student.subscriptionSubjects;
  const pathSubjects = getCourseSubjects(student);
  // Retain existing grants outside this path when saving an older account.
  const choices = [...pathSubjects, ...COURSE_SUBJECTS.filter(subject => selected?.includes(subject.id) && !pathSubjects.includes(subject))];
  return `<section class="account-management"><div class="section-heading">${icon('card')}<div><h3>Subscription settings</h3><p>Choose the subjects and subscription duration.</p></div></div>
    <p id="action-status" role="status" aria-live="polite"></p><button type="button" class="button button-outline" data-reload-student ${student.subscriptionBilling ? 'hidden' : ''}>${icon('refresh')}Refresh student profile</button>
    <fieldset id="account-controls"><legend class="visually-hidden">Subscription and account access</legend>
      <form id="subscription-form"><fieldset class="scope-options"><legend>Included subjects</legend>
        <label><input type="radio" name="subscriptionScope" value="all" ${selected == null ? 'checked' : ''}>${icon('book')}<span>All subjects<small>Full access</small></span></label>
        <label><input type="radio" name="subscriptionScope" value="selected" ${selected != null ? 'checked' : ''}>${icon('check')}<span>Selected subjects<small>One or more subjects</small></span></label></fieldset>
        <fieldset class="subject-picker" ${selected == null ? 'hidden' : ''}><legend>Choose subjects</legend>${choices.map(subject => `<label><input type="checkbox" name="subscriptionSubjects" value="${subject.id}" ${selected?.includes(subject.id) ? 'checked' : ''}><span>${icon(subjectIcons[subject.id] || subjectIcons[subject.artwork] || 'book')}${esc(subjectName(subject.id))}${pathSubjects.includes(subject) ? '' : ' (previously granted)'}</span></label>`).join('')}</fieldset>
        <p class="selection-summary" data-scope-summary role="status">${selected == null ? 'Super covers all subjects.' : `${number(selected.length)} subjects selected`}</p>
        <div class="subscription-fields"><label for="subscription-duration">Duration<select id="subscription-duration" name="duration"><option value="keep" ${hasSubscription ? '' : 'hidden'} ${subscribed(student) ? 'selected' : ''}>Keep current expiry</option><option value="year" ${subscribed(student) ? '' : 'selected'}>One year</option><option value="month">One month</option><option value="week">One week</option><option value="permanent">No expiry</option><option value="custom">Set an expiry date</option></select></label>
        <label data-expiry-field hidden>Expiry date<input type="date" id="subscription-expiry" name="expiresAt" min="${new Date(Date.now() + 86400000).toISOString().slice(0,10)}"></label></div>
        ${student.subscriptionPeriods ? `<h4>Coverage by subject</h4><dl class="account-info">${Object.entries(student.subscriptionPeriods).map(([id,end]) => `<div><dt>${esc(id === '*' ? 'All subjects' : subjectName(id))}</dt><dd>${date(end,'No expiry')}</dd></div>`).join('')}</dl>` : `<p class="field-help">${student.subscriptionExpiresAt ? `Current expiry ${date(student.subscriptionExpiresAt)}.` : hasSubscription ? 'The current subscription has no expiry.' : 'The subscription starts when you save.'}</p>`}
        <p class="field-help">Paid renewals extend the selected subjects from their current expiry, or from today if expired. Other paid subjects keep their coverage.</p>
        ${student.subscriptionBilling ? billingControls(student.subscriptionBilling,selected,subscribed(student))
          : '<p class="field-help">Subscription billing is unavailable. Refresh this profile before granting access.</p>'}
        <button class="button button-primary" type="submit" ${student.subscriptionBilling ? '' : 'disabled'}>${icon('check')}<span>${hasSubscription ? 'Save subscription' : 'Activate subscription'}</span></button>
      </form>
      <section class="access-controls"><div class="section-heading">${icon('shield')}<div><h3>Offline study</h3><p>The weekly check is ${student.subscriptionBilling?.offlineReconnectExempt ? 'waived' : 'required'}. Changes take effect on the student’s next online account check. Subject and subscription limits still apply.</p></div></div>
        <button type="button" class="button button-outline" data-offline-exception>${student.subscriptionBilling?.offlineReconnectExempt ? 'Require weekly reconnect' : 'Waive weekly reconnect'}</button></section>
      <section class="access-controls"><div class="section-heading">${icon('shield')}<div><h3>Account access</h3><p>Suspended students retain their progress and subscription.</p></div></div><div class="account-actions">${hasSubscription ? `<button type="button" class="button button-outline" data-account-action="revoke">${icon('card')}End subscription</button>` : ''}<button type="button" class="button button-outline" data-account-action="${suspended(student) ? 'restore' : 'suspend'}">${icon(suspended(student) ? 'check' : 'pause')}${suspended(student) ? 'Restore access' : 'Suspend access'}</button></div></section>
      <details class="danger-zone"><summary>${icon('trash')}Delete account</summary><p>Permanently deletes the account and learning progress.</p><button type="button" class="button button-danger" data-account-action="delete">${icon('trash')}Delete student account</button></details>
      <div id="account-confirmation" class="confirmation" role="alertdialog" aria-modal="false" aria-labelledby="confirmation-title" hidden></div>
    </fieldset></section>`;
}

export function studentDetail(student) {
  const parts = student.parts || [];
  return `<div class="detail-heading">${avatar(student)}<div><h2 id="detail-title"><bdi>${esc(student.username)}</bdi></h2><p>Account <bdi>#${esc(student.id)}</bdi> · ${pathLabel(student)}</p></div>${badge(student)}</div>
    ${!suspended(student) ? `<div class="detail-preview">${studentPreviewLink(student)}<p>Open a preview with this account’s saved progress.</p></div>` : ''}
    <div class="detail-tabs" role="tablist" aria-label="Student profile"><button id="tab-overview" role="tab" aria-selected="true" aria-controls="panel-overview" data-detail-tab="overview">${icon('users')}Overview</button><button id="tab-subscription" role="tab" aria-selected="false" aria-controls="panel-subscription" data-detail-tab="subscription" tabindex="-1">${icon('card')}Subscription</button><button id="tab-progress" role="tab" aria-selected="false" aria-controls="panel-progress" data-detail-tab="progress" tabindex="-1">${icon('chart')}Learning</button></div>
    <section id="panel-overview" role="tabpanel" aria-labelledby="tab-overview"><div class="section-heading">${icon('users')}<h3>Account details</h3></div>
    <dl class="account-info">${[['Phone number',student.phone || 'Not provided','phone'],['Curriculum',curriculumLabel(student),'book'],['Registration date',date(student.createdAt),'calendar'],['Last activity',date(student.lastActivity,'No activity yet'),'clock'],['Included subjects',hasPlan(student) ? scopeLabel(student) : 'Free account','card'],[student.subscriptionPeriods ? 'Next coverage change' : 'Subscription expiry',date(student.subscriptionExpiresAt,hasPlan(student) ? 'No expiry' : 'No subscription'),'calendar']].map(([label,value,name]) => `<div><dt>${icon(name)}${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
    <div class="section-heading">${icon('chart')}<h3>Learning summary</h3></div><dl class="metrics">${[['Level',student.level,'trophy'],['XP',student.totalXp,'chart'],['Day streak',student.streak,'calendar'],['Correct answers',student.questionsSolved,'check'],['Completed parts',student.completedParts,'book'],['Needs review',student.mustReviewCount,'refresh']].map(([label,value,name]) => `<div><dt>${icon(name)}${label}</dt><dd>${number(value)}</dd></div>`).join('')}</dl></section>
    <section id="panel-subscription" role="tabpanel" aria-labelledby="tab-subscription" hidden>${accountControls(student)}</section>
    <section id="panel-progress" role="tabpanel" aria-labelledby="tab-progress" hidden><div class="section-heading">${icon('book')}<div><h3>Lesson progress</h3><p>Open a lesson part to see answers and reviews.</p></div></div>${parts.length ? parts.map(part => {
      const lesson = getSubjectRoadmapLesson(part.subjectId,part.lessonId);
      const label = lesson?.parts.find(item => item.id === part.partId)?.label || part.partId;
      const review = part.review || [];
      return `<details class="part"><summary><span class="part-icon">${icon(part.completed ? 'check' : 'book')}</span><span><strong>${esc(subjectName(part.subjectId))} · <bdi>${esc(lesson?.label || part.lessonId)}</bdi></strong><small><bdi>${esc(label)}</bdi></small></span><span class="part-state">${part.completed ? 'Complete' : 'In progress'}</span></summary><div class="part-content"><p>${number(part.rewardXp)} XP · ${number(part.completedStepIds?.length)} steps completed · ${number(review.filter(item => item.solved).length)} Correct answers</p><p>Last activity ${date((part.activityDates || []).slice().sort().at(-1))}</p><ul class="question-history">${review.map(item => `<li>${icon(item.solved ? 'check' : 'alert')}<span><bdi>${esc(item.stepId)}</bdi><small>${item.solved ? 'Correct answer' : 'Unsolved'} · ${number(item.misses)} errors${item.active ? ' · Needs review' : ''}</small></span></li>`).join('')}</ul></div></details>`;
    }).join('') : `<div class="empty-state">${icon('book')}<h3>No learning activity yet</h3><p>Activity appears after the student starts answering questions.</p></div>`}</section>`;
}
const hasPlan = student => subscribed(student) || student.subscriptionType === 'subscribed';
