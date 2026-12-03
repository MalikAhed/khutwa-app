import { getSessionToken } from "./auth-api.mjs";
import { sendJson } from "./http.mjs";
import { readReportCursor } from './owner-question-reports.mjs';

export const STUDENT_DASHBOARD_PATH = "/students";

export function renderStudentDashboard({version="", reportsAvailable=true}={}) {
  const suffix=version?`?v=${encodeURIComponent(version)}`:"";
  return `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#f5f7f9"><meta name="color-scheme" content="only light">
<title>Khutwa Admin</title><link rel="icon" href="/assets/icons/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/src/styles/student-dashboard.css${suffix}"><script type="module" src="/src/ui/student-dashboard.js${suffix}"></script></head>
<body><a class="skip-link" href="#main-content">Skip to content</a>
<aside class="sidebar">
  <a class="brand" href="/students" aria-label="Khutwa Admin home"><span class="brand-mark" data-icon="brand"></span><span class="brand-label"><strong>Khutwa</strong><small>Admin workspace</small></span></a>
  <nav class="navigation" aria-label="Administration">
    <button type="button" class="nav-item" aria-label="Students" data-dashboard-page="students" aria-current="page" aria-controls="student-workspace"><span data-icon="users"></span><span class="nav-label">Students</span></button>
    <button type="button" class="nav-item" aria-label="Payments" data-dashboard-page="payments" aria-controls="payments-panel"><span data-icon="card"></span><span class="nav-label">Payments</span></button>
    <button type="button" class="nav-item" aria-label="Teachers" data-dashboard-page="teachers" aria-controls="teachers-panel"><span data-icon="teacher"></span><span class="nav-label">Teachers</span></button>
    <button type="button" class="nav-item" aria-label="Question reports" data-dashboard-page="reports" aria-controls="reports-panel"${reportsAvailable ? "" : " hidden"}><span data-icon="flag"></span><span class="nav-label"><span class="nav-label-prefix">Question </span>reports</span></button>
  </nav>
  <a class="home-link" href="/" aria-label="Back to learning"><span data-icon="home"></span><span class="nav-label">Back to learning</span></a>
</aside>
<main id="main-content" tabindex="-1">
  <header class="page-heading">
    <div><h1 id="page-title">Students</h1><p id="page-description">Find students, review progress, and manage access.</p></div>
    <button id="open-preview" class="button button-outline" type="button" aria-haspopup="dialog"><span data-icon="eye"></span>Preview by plan</button>
  </header>
  <div id="student-workspace">
    <details id="payment-agent-access">
      <summary>Payment agent access</summary>
      <p>Each key expires after 30 days. It lets your agent review orders and receipts, confirm payments and grant annual access, prepare monthly statements, and record completed teacher payouts.</p>
      <form><label>Agent name <input name="label" maxlength="80" autocomplete="off" required placeholder="My payment agent"></label> <button class="button button-outline">Create key</button></form>
      <div data-agent-secret hidden><label>One-time key <input readonly autocomplete="off" spellcheck="false"></label>
        <p>Copy this key into your agent’s secret settings as <code>KHUTWA_PAYMENT_AGENT_TOKEN</code>.</p>
        <button type="button" class="button button-outline" data-dismiss-secret>Hide key</button></div>
      <p role="status"></p><ul aria-label="Payment agent keys"></ul>
    </details>
    <section id="students-panel" class="student-panel" aria-labelledby="list-title">
      <div class="directory-controls">
        <div class="directory-toolbar">
          <div class="panel-title"><h2 id="list-title">Student directory</h2><span class="panel-count"><span id="student-count">—</span> total</span></div>
          <div class="directory-search">
            <form id="student-search" role="search">
              <label class="search-field"><span class="visually-hidden">Student name or phone number</span><span data-icon="search"></span><input id="search" name="search" type="search" placeholder="Name or phone" maxlength="100" autocomplete="off"></label>
              <button type="submit" class="button button-primary">Search</button>
            </form>
            <button id="refresh" type="button" class="icon-button" aria-label="Refresh student directory" title="Refresh student directory"><span data-icon="refresh"></span></button>
          </div>
        </div>
        <div class="student-filters" role="group" aria-label="Filter students by account status">
          <button type="button" class="student-filter" data-filter="all" aria-pressed="true" aria-controls="students">All <span data-student-total="all">—</span></button>
          <button type="button" class="student-filter" data-filter="subscribed" aria-pressed="false" aria-controls="students">Super <span data-student-total="subscribed">—</span></button>
          <button type="button" class="student-filter" data-filter="free" aria-pressed="false" aria-controls="students">Free <span data-student-total="free">—</span></button>
          <button type="button" class="student-filter" data-filter="suspended" aria-pressed="false" aria-controls="students">Suspended <span data-student-total="suspended">—</span></button>
        </div>
      </div>
      <p id="status" class="panel-status" role="status">Loading students…</p>
      <div id="students"></div>
      <div id="student-list-footer" class="table-footer" hidden><p id="loaded-count"></p><p id="load-status" role="status"></p><button id="load-more" type="button" class="button button-outline" hidden>Load more</button></div>
    </section>
  </div>
  <section id="payments-panel" class="teacher-workspace" aria-labelledby="page-title" hidden></section>
  <section id="teachers-panel" class="teacher-workspace" data-teacher-workspace aria-labelledby="page-title" hidden></section>
  <section id="reports-panel" class="student-panel" aria-labelledby="report-list-title" hidden>
    <div class="panel-toolbar"><div class="panel-title"><h2 id="report-list-title">Report inbox</h2><span class="panel-count"><span id="report-count">—</span> total</span></div><button id="refresh-reports" type="button" class="button button-outline"><span data-icon="refresh"></span>Refresh</button></div>
    <p id="report-status" class="panel-status" role="status">Loading reports…</p>
    <div id="question-reports"></div>
    <div id="report-list-footer" class="table-footer" hidden><p id="report-loaded-count"></p><button id="load-more-reports" type="button" class="button button-outline" hidden>Load more</button></div>
  </section>
</main>
<dialog id="student-detail" aria-labelledby="detail-title"><div class="dialog-top"><span>Student profile</span><button id="close-detail" class="icon-button" type="button" aria-label="Close student profile"><span data-icon="close"></span></button></div><div id="detail-content"></div></dialog>
<dialog id="student-preview" class="student-preview" aria-labelledby="student-preview-title">
  <div class="dialog-top"><h2 id="student-preview-title">Preview by plan</h2><button id="close-preview" class="icon-button" type="button" aria-label="Close preview"><span data-icon="close"></span></button></div>
  <p>Choose a curriculum and plan for a sample student.</p>
  <form action="/" method="get">
    <label>Curriculum and track
      <select name="student-preview">
        <option value="gaza:scientific">Gaza · Scientific</option>
        <option value="gaza:literary">Gaza · Literary</option>
        <option value="full-palestinian:scientific">Palestine · Scientific</option>
        <option value="full-palestinian:literary">Palestine · Literary</option>
      </select>
    </label>
    <label>Plan
      <select name="preview-plan">
        <option value="free">Free</option>
        <option value="subscribed">Khutwa Super</option>
      </select>
    </label>
    <button type="submit" class="button button-primary">Open preview<span data-icon="arrow"></span></button>
  </form>
</dialog>
<noscript><p>Enable JavaScript to use Khutwa Admin.</p></noscript></body></html>`;
}

export function createStudentDashboardHandler(accountStore) {
  return async (request,response,pathname) => {
    if(request.method!=="GET"){response.writeHead(405,{Allow:"GET"}).end();return;}
    const account=accountStore.getAccountForSession(getSessionToken(request));
    if(!account && pathname===STUDENT_DASHBOARD_PATH) {
      response.writeHead(302,{Location:"/?flow=sign-in","Cache-Control":"no-store"}).end();return;
    }
    if(!account?.isOwner || account.accountType==="banned") {
      sendJson(response,account?403:401,{error:"هذه الصفحة متاحة لمالك التطبيق فقط."});return;
    }
    if(pathname===STUDENT_DASHBOARD_PATH){
      response.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}).end(renderStudentDashboard());return;
    }
    const url=new URL(request.url,"http://localhost");
    if(pathname==='/api/owner/question-reports') {
      const cursor=url.searchParams.get('cursor')||'';
      try {readReportCursor(cursor);} catch {sendJson(response,400,{error:'طلب غير صالح.'});return;}
      try {sendJson(response,200,await accountStore.questionFeedback.ownerReports(cursor));}
      catch {sendJson(response,500,{error:'تعذّر تحميل البلاغات. حاول مجددًا.'});}
      return;
    }
    if(pathname==="/api/owner/students") {
      const offset=Number(url.searchParams.get("offset")||0);
      const search=(url.searchParams.get("search")||"").trim();
      const filter=url.searchParams.get("filter")||"all";
      if(!Number.isSafeInteger(offset)||offset<0||search.length>100||!["all","free","subscribed","suspended"].includes(filter)) {sendJson(response,400,{error:"طلب غير صالح."});return;}
      sendJson(response,200,accountStore.students.list({search,offset,filter}));return;
    }
    const id=pathname.match(/^\/api\/owner\/students\/([1-9]\d*)$/)?.[1];
    const student=id?await accountStore.students.get(id):null;
    if (!student) { sendJson(response,404,{error:"لم يتم العثور على الطالب."}); return; }
    const subscriptionBilling = await accountStore.studentSubscriptions.info(Number(id));
    sendJson(response,200,{...student,subscriptionBilling,
      ratings:accountStore.questionFeedback.ratings(student.id),
      hiddenQuestions:accountStore.questionFeedback.hidden(student.id),
    });
  };
}
