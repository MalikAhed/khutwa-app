import { escapeHtml as esc } from '../lib/dom.js';
import { getSubjectRoadmapLesson } from '../data/subject-roadmaps.js';
import { icon,number,date,subjectName } from './student-dashboard-view.js';

const reasons = {question:'Question error',answer:'Answer error',display:'Display issue',other:'Other feedback'};

function reportCard(report) {
  const lesson = getSubjectRoadmapLesson(report.subjectId,report.lessonId);
  const subject = subjectName(report.subjectId);
  const part = lesson?.parts.find(item => item.id === report.partId)?.label || report.partId;
  return `<article class="report-card" data-report-key="${esc(`${report.accountId}:${report.id}`)}">
    <div class="report-heading"><span class="report-reason">${icon('flag')}${esc(reasons[report.reason] || report.reason)}</span><time datetime="${esc(report.createdAt)}">${date(report.createdAt)}</time></div>
    <h3>${esc(subject)} <span>· <bdi>${esc(lesson?.label || report.lessonId)}</bdi></span></h3>
    <p class="report-part" dir="auto">${esc(part)}</p>
    <p class="report-note" dir="auto">${report.details ? esc(report.details) : '<span>No comment provided.</span>'}</p>
    <div class="report-meta"><span>${icon('person')}<bdi>${esc(report.username)}</bdi></span><bdi title="Question ID">${esc(report.stepId)}</bdi></div>
    <details class="report-question" data-report-preview><summary>${icon('book')}View question and answer${icon('arrow')}</summary><div class="report-question-content" data-report-content role="region" aria-label="Reported question"></div></details>
  </article>`;
}

async function renderQuestionPreview(container,report) {
  const [{loadSubjectLessonPart},{parseLessonMarkdown},{renderMarkdownDocument,renderLessonInline},{questionExplanation}] = await Promise.all([
    import('../data/lessons/subject-lesson-registry.js'),import('../markdown/lesson-authoring.js'),
    import('../markdown/renderer.js'),import('../domain/question-explanations.js'),
  ]);
  const lesson = await loadSubjectLessonPart(report.subjectId,report.lessonId,report.partId);
  const step = lesson?.authoringSource && parseLessonMarkdown(lesson.authoringSource).steps.find(item => item.id === report.stepId);
  if (!step?.content) throw new Error('This question is unavailable in the current lesson. Its ID is shown above.');
  if (!container.isConnected) return;
  const locale = lesson.locale || (report.subjectId === 'english' ? 'en' : 'ar');
  const inline = text => renderLessonInline(text || '',{locale});
  const markdown = text => renderMarkdownDocument(text || '',{locale});
  const content = step.content;
  const explanation = questionExplanation(step);
  container.innerHTML = `<div class="report-published-question" dir="${locale === 'en' ? 'ltr' : 'rtl'}" lang="${locale}">
    ${content.prompt ? `<h4>${inline(content.prompt)}</h4>${content.example ? markdown(content.example) : ''}` : markdown(content.body)}
    ${content.answers?.length ? `<ul class="report-answers">${content.answers.map(answer => `<li${answer.correct ? ' class="is-correct"' : ''}><span>${inline(answer.text)}</span>${answer.correct ? `<span class="report-answer-label" lang="en" dir="ltr">${icon('check')}Correct answer</span>` : ''}</li>`).join('')}</ul>` : content.finalAnswer ? `<h4 class="report-answer-heading" lang="en" dir="ltr">Answer</h4>${markdown(content.finalAnswer)}` : ''}
    ${explanation ? `<div class="report-solution"><h4 lang="en" dir="ltr">Explanation</h4>${markdown(explanation.markdown)}</div>` : ''}
  </div>`;
}

export function mountStudentReports({request}) {
  const list = document.querySelector('#question-reports');
  const status = document.querySelector('#report-status');
  const more = document.querySelector('#load-more-reports');
  const refresh = document.querySelector('#refresh-reports');
  const footer = document.querySelector('#report-list-footer');
  let reports = [], nextCursor = null, controller, initialized = false, loading = false;

  const cancel = () => {controller?.abort();loading = false;list.removeAttribute('aria-busy');more.disabled = false;refresh.disabled = false;};
  async function load({append = false} = {}) {
    if (append && (loading || !nextCursor)) return;
    cancel();
    const current = new AbortController();controller = current;loading = true;
    list.setAttribute('aria-busy','true');more.disabled = true;refresh.disabled = true;
    status.textContent = append ? 'Loading more reports…' : 'Loading reports…';
    try {
      const values = append ? reports.slice() : [];
      const seen = new Set(values.map(report => `${report.accountId}:${report.id}`));
      const target = values.length + 50;
      let cursor = append ? nextCursor : '', data;
      do {
        data = await request(`/api/owner/question-reports?${new URLSearchParams(cursor ? {cursor} : {})}`,{signal:current.signal});
        if (current.signal.aborted) return;
        if (!Array.isArray(data.reports) || !(data.nextCursor === null || typeof data.nextCursor === 'string'))
          throw new Error('The reports could not be read. Refresh to try again.');
        for (const report of data.reports) {
          const key = `${report.accountId}:${report.id}`;
          if (!seen.has(key)) {seen.add(key);values.push(report);}
        }
        if (data.nextCursor && data.nextCursor === cursor) throw new Error('Could not load more reports. Try again.');
        cursor = data.nextCursor;
      } while (cursor && values.length < target);
      if (current.signal.aborted) return;
      reports = values.sort((a,b) => b.createdAt.localeCompare(a.createdAt));nextCursor = cursor;initialized = true;
      list.innerHTML = reports.length ? `<div class="report-list">${reports.map(reportCard).join('')}</div>`
        : `<div class="empty-state">${icon('flag')}<h3>No reports yet</h3><p>Reports appear here when students flag a question.</p></div>`;
      document.querySelector('#report-count').textContent = number(reports.length)+(nextCursor ? '+' : '');
      document.querySelector('#report-loaded-count').textContent = reports.length ? `Showing ${number(reports.length)} report${reports.length === 1 ? '' : 's'}` : '';
      status.textContent = '';
      footer.hidden = !reports.length;
      more.hidden = !nextCursor;more.textContent = 'Load more';
    } catch (error) {
      if (current.signal.aborted) return;
      status.textContent = error.status === 401 ? 'Your session has ended. Sign in to continue.'
        : error.status === 403 ? 'Only the app owner can access this workspace.' : 'Could not load reports. Refresh to try again.';
      if (reports.length) status.textContent += ' Previously loaded reports are still available.';
      else list.innerHTML = `<div class="empty-state">${icon('alert')}<h3>Could not load reports</h3><p>${esc(error.message)}</p></div>`;
      if (append) {more.hidden = false;more.textContent = 'Retry';}
    } finally {
      if (controller === current) {loading = false;list.removeAttribute('aria-busy');more.disabled = false;refresh.disabled = false;}
    }
  }
  list.addEventListener('toggle',async event => {
    const preview = event.target;
    if (!(preview instanceof HTMLDetailsElement) || !preview.open || preview.dataset.loaded || preview.dataset.loading) return;
    const report = reports.find(item => `${item.accountId}:${item.id}` === preview.closest('[data-report-key]').dataset.reportKey);
    if (!report) return;
    const content = preview.querySelector('[data-report-content]');
    preview.dataset.loading = 'true';content.innerHTML = '<p role="status">Loading question…</p>';
    try {await renderQuestionPreview(content,report);preview.dataset.loaded = 'true';}
    catch (error) {content.innerHTML = `<p role="status">${esc(error.message || 'Could not load the question. Close and reopen it to retry.')}</p>`;}
    finally {delete preview.dataset.loading;}
  },true);
  refresh.addEventListener('click',() => void load());
  more.addEventListener('click',() => void load({append:true}));
  return {load,cancel,open:() => {if (!initialized && !loading) void load();}};
}
