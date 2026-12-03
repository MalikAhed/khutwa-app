import { hasFreeLessonPractice } from './domain/free-practice.js';
import { createOfflineAccess } from "./services/offline-access.js";
import { mountOfflineAccess } from "./ui/offline-access.js";
import { createLearnerResources } from "./services/learner-resources.js";
import { mountEnergyDepletion } from "./ui/energy-depletion.js";
import { createServerProgressAdapter } from "./services/server-progress.js";
import { applyServerDataReset } from "./services/server-data-reset.js";
import { readAppConfig } from "./app/app-config.js";
import { createViewLifecycle } from "./app/view-lifecycle.js";
import { animateView } from "./ui/view-motion.js";
import { mountComingSoonToast } from "./ui/coming-soon.js";
import { createRouteUrl, isUnlockedPage, readRoute } from "./app/route.js";
import { prefersReducedMotion } from "./lib/dom.js";
import { createLearnerSession } from "./services/learner-session.js";
import { createReferralAttribution } from "./services/referral-attribution.js";
import { mountReferralInvitation } from "./ui/referral-invitation.js";
import { getBrowserLearnerStorage } from "./services/learner-storage.js";
import { renderCourseMap, updateRatedSubjectCards } from "./ui/course-map.js";
import { createAuthHeader } from "./ui/auth-header.js";
import { mountLearnerDashboard } from "./ui/learner-dashboard.js";
import { createSubjectLearningController } from "./ui/subject-learning.js";
import { createVisitorFlow } from "./ui/visitor-flow.js";
import { createSubjectProgressStore } from "./services/subject-progress-store.js";
import { createSessionProgressAdapter } from "./services/session-progress.js";
import { createIndexedDbProgressAdapter } from "./services/indexeddb-progress.js";
import { mountProgressFeedback } from "./ui/progress-feedback.js";
import { mountAppShell } from "./ui/app-shell.js";
import { createRockyTour } from "./ui/rocky-tour.js";
import { createQuestionFeedback } from "./services/question-feedback.js";
import { getSubjectRoadmap } from "./data/subject-roadmaps.js";
import { watchPreviewUpdates } from "./services/preview-updates.js";
import { configureBackgroundLoading } from './app/background-loading.js';
import { createStudentPreviewStorage, verifyStudentPreview, watchStudentPreviewSession } from "./app/student-preview.js";

const APP_TITLE = "خطوة";
const ROCKY_TOUR_ENABLED = true;
const appConfig = readAppConfig(document);
const initialUrl = new URL(window.location.href);
const previewRequested = initialUrl.searchParams.has("student-preview");
const referralRequested = initialUrl.searchParams.has("ref");
const studentPreview = previewRequested ? await verifyStudentPreview(initialUrl.searchParams, appConfig.apiBase) : null;
if (studentPreview?.targetId) watchStudentPreviewSession(appConfig.apiBase);
if (previewRequested) {
  if (!studentPreview && initialUrl.searchParams.get("student-preview") === "student") {
    throw Object.assign(new Error("تعذّر فتح معاينة الطالب. أعد المحاولة أو ارجع إلى لوحة إدارة الطلاب."), {code:"account-unavailable"});
  }
  if (studentPreview) initialUrl.searchParams.delete("flow");
  else {
    initialUrl.searchParams.delete("student-preview");
    initialUrl.searchParams.delete("preview-plan");
    initialUrl.searchParams.delete("student-id");
  }
}
const remoteAccounts = appConfig.accountMode === "http" && !studentPreview;
const fullPalestineAvailable = appConfig.fullPalestineAvailable || Boolean(studentPreview && !studentPreview.targetId);
const subjectAvailable = subjectId => fullPalestineAvailable || !subjectId?.startsWith("outside-gaza-");
const previewStorage = studentPreview ? createStudentPreviewStorage(studentPreview) : null;
const offlineStorage = studentPreview ? null : { getItem:key => window.localStorage.getItem(key), setItem:(key,value) => window.localStorage.setItem(key,value) };
const referralAttribution = remoteAccounts ? createReferralAttribution({
  baseUrl:appConfig.apiBase.replace(/\/auth$/, "/referrals"),
  storage:{ ...offlineStorage, removeItem:key => window.localStorage.removeItem(key) },
}) : null;
if (referralRequested && !referralAttribution) initialUrl.searchParams.delete("ref");
if (previewRequested || (referralRequested && !referralAttribution)) window.history.replaceState(window.history.state, "", initialUrl);
if (referralRequested && referralAttribution) {
  const code = initialUrl.searchParams.get("ref");
  void referralAttribution.capture(code, () => {
    const currentUrl = new URL(window.location.href);
    if (currentUrl.searchParams.get("ref") !== code) return;
    currentUrl.searchParams.delete("ref");
    window.history.replaceState(window.history.state, "", currentUrl);
  });
}
const offlineAccess = createOfflineAccess({ storage:offlineStorage });
if (remoteAccounts) {
  try { await applyServerDataReset({ allowOffline:offlineAccess.inspect().allowed }); }
  catch (error) {
    if (navigator.onLine === false) throw Object.assign(new Error(error instanceof Error ? error.message : "Reconnect to verify offline access.", { cause:error }), { code:"offline-reconnect" });
    throw error;
  }
}
const learnerStorage = studentPreview ? null : getBrowserLearnerStorage(undefined, { persistent:appConfig.accountMode === "fixture" });
const browserLocalStorage = () => ({ getItem:(key) => window.localStorage.getItem(key) });
const resourceStore = createLearnerResources({
  storage:previewStorage || offlineStorage,
  getAccountType:() => productService.getAccountType(),
  hasSuperAccess:key => productService.hasSuperAccess(key),
  now:() => remoteAccounts ? offlineAccess.inspect().now : Date.now(),
  apiBase:remoteAccounts ? "/api/progress" : null,
});
const reportProgressRecovery = (error, ownerId) => progressStore.reportRecoveryWarning(ownerId, error);
const guestProgress = studentPreview ? null : createSessionProgressAdapter({
  // Read lazily so a denied storage getter reaches the shared save feedback.
  storage:{
    getItem:(key) => window.sessionStorage.getItem(key),
    setItem:(key, value) => window.sessionStorage.setItem(key, value),
  },
  onError:reportProgressRecovery,
});
const memberProgress = studentPreview ? null : createIndexedDbProgressAdapter({ legacyStorage:browserLocalStorage(), onError:reportProgressRecovery });
const serverProgress = remoteAccounts ? createServerProgressAdapter({local:memberProgress, onError:reportProgressRecovery, onResources:resourceStore.confirm,
  requiresOnlineAnswer:(_owner,key) => !productService.hasSuperAccess(key) && !((productService.getAccountType() === "subscribed" || (productService.isOffline() && productService.hasOfflineException())) && hasFreeLessonPractice(key))}) : null;
const progressAdapterFor = (owner) => owner === "guest" ? guestProgress : owner.startsWith("account:") && serverProgress ? serverProgress : memberProgress;
const progressStore = createSubjectProgressStore({ resourceStore, storage:previewStorage, adapter:studentPreview ? undefined : {
  isRemoteOwner:(owner) => owner.startsWith("account:") && Boolean(serverProgress),
  read:(owner) => progressAdapterFor(owner).read(owner),
  readCached:(owner) => progressAdapterFor(owner).readCached?.(owner) || progressAdapterFor(owner).read(owner),
  sync:async (owner) => { await progressAdapterFor(owner).sync?.(owner); },
  update:(update) => progressAdapterFor(update.value.ownerId).update(update),
  close:() => memberProgress.close(),
} });
const productService = createLearnerSession({
  progressStore,
  offlineAccess,
  storage: learnerStorage,
  apiBase: remoteAccounts ? appConfig.apiBase : null,
  studentPreview,
  fullPalestineAvailable,
  referralAttribution,
});
const restoredSession = await productService.restoreSession();
// A verified lease can resume offline. Otherwise show reconnect recovery;
// never clear answers or mistake an outage for a confirmed sign-out.
if (restoredSession.status === "unavailable") {
  const message = 'error' in restoredSession && restoredSession.error;
  throw Object.assign(new Error(message || "Reconnect to verify offline access. Saved work is preserved."), { code:message ? "account-unavailable" : "offline-reconnect" });
}
productService.subscribe(configureBackgroundLoading({hasOfflineException:() => productService.hasOfflineException(), getAccountType:() => productService.getAccountType(), getSelection:() => productService.getVisitorSelection()}));
await progressStore.ready(productService.getLearnerProgressOwner());
let progressOwner = productService.getLearnerProgressOwner();
productService.subscribe(() => {
  const owner = productService.getLearnerProgressOwner();
  if (owner !== progressOwner) { progressOwner = owner; void progressStore.ready(owner); }
});
const refreshProgress = async () => {
  if (document.hidden) return;
  // Check backend continuity and identity before any outbox upload.
  if (remoteAccounts) {
    try {
      if (!await applyServerDataReset({ allowOffline:true })) return;
      const restored = await productService.restoreSession();
      if (restored.status !== "signed-in") return;
    } catch { return; }
  }
  await progressStore.retry(productService.getLearnerProgressOwner());
};
document.addEventListener("visibilitychange", refreshProgress);
window.addEventListener("online", refreshProgress);
window.addEventListener("pageshow", refreshProgress);
window.addEventListener("focus", refreshProgress);
setInterval(refreshProgress, 60000);
const offlineGate = remoteAccounts ? mountOfflineAccess({ service:productService, resourceStore, reconnect:refreshProgress,
  getStudyKey:() => {const route=readRoute(window.location.search);return {subjectId:route.subject,lessonId:route.lesson};},
  onReturnHome:() => selectPage(getPageTarget('learn'),{historyMode:'replace'}) }) : null;
const elements = mountAppShell();
const page = document.querySelector("main.page");
if (referralAttribution && page instanceof HTMLElement) {
  mountReferralInvitation({ container:page, service:productService, attribution:referralAttribution });
  if (!referralRequested) void referralAttribution.validate();
}
if (studentPreview?.targetId) {
  const notice = document.createElement("p");
  notice.className = "student-preview-notice";
  const name = document.createElement("bdi");
  name.textContent = studentPreview.displayName;
  notice.append("معاينة حساب ", name, " · ", Array.isArray(studentPreview.ratings)
    ? "إجاباتك وتقييماتك مؤقتة داخل المعاينة. رصيد الطاقة والجواهر تجريبي."
    : "إجاباتك وتقييماتك مؤقتة داخل المعاينة. تظهر التقييمات المستنتجة من إجابات الطالب، والرصيد تجريبي.");
  elements.courseUnits.before(notice);
}
if (!studentPreview) watchPreviewUpdates({
  canReload:() => !document.body.matches(".ui-lab-open,.product-flow-active")
    && !elements.main.matches(".lesson-mode,.coming-mode")
    && !document.querySelector('dialog[open]')
    && progressStore.getSaveState(productService.getLearnerProgressOwner()) === "saved",
  subscribe:progressStore.subscribe,
  beforeReload:async () => {
    const owner = productService.getLearnerProgressOwner();
    if (!remoteAccounts || !owner.startsWith('account:')) return true;
    await progressStore.refresh(owner);
    return owner === productService.getLearnerProgressOwner() && (await memberProgress.pending(owner)).length === 0;
  },
});
const comingSoonToast = mountComingSoonToast(elements.comingSoonToast);
mountProgressFeedback({ store:progressStore, service:productService });
const viewLifecycle = createViewLifecycle();
let pathScrollPosition = 0;
let pendingMapReturn = false;
let pendingAccountRoute = null;
renderCourseMap(elements.courseUnits, { selection:productService.getVisitorSelection() });
mountLearnerDashboard({
  container: elements.courseUnits,
  service: productService,
  progressStore,
  resourceStore,
  onSuperOffer:() => {
    const operation = viewLifecycle.begin();
    const offer = mountEnergyDepletion({ resourceStore, ownerId:productService.getLearnerProgressOwner(), learnerName:productService.getLearnerDisplayName(), selection:productService.getVisitorSelection(),
      getSubscriptionContact:productService.getSubscriptionContact,
      signal:operation.signal, autoShowEmpty:false, returnFocus:elements.navigationItems[0] });
    operation.add(offer.destroy);
    offer.showOffer();
  },
});
const authHeader = createAuthHeader({
  resourceStore,
  guest: elements.authGuest,
  member: elements.authMember,
  label: elements.accountLabel,
  flowButtons: elements.authFlowButtons,
  signOutButton: elements.authSignOut,
  courseContainer: elements.courseUnits,
  service: productService,
  progressStore,
  onExitPreview: studentPreview ? () => window.location.assign("/students") : undefined,
  onFlow: (flow) => openVisitorFlow(flow),
});

function writeRoute(route, historyMode) {
  if (historyMode === "none") return false;
  const nextUrl = createRouteUrl(window.location.href, route);
  if (nextUrl.href === window.location.href) return false;
  const state = { ...(window.history.state || {}), fullStackQuest: true };
  const previous = readRoute(window.location.search);
  delete state.subjectMapBehind;
  if (historyMode !== "replace" && route.lesson && previous.subject === route.subject && !previous.lesson)
    state.subjectMapBehind = route.subject;
  window.history[historyMode === "replace" ? "replaceState" : "pushState"](
    state,
    "",
    nextUrl,
  );
  return true;
}

const questionFeedback = createQuestionFeedback({ service:productService, progressStore,
  apiBase:remoteAccounts ? appConfig.apiBase?.replace(/\/auth$/, "") : null,
  storage:previewStorage || offlineStorage,
});
const rockyTour = ROCKY_TOUR_ENABLED ? createRockyTour({ service:productService,
  storage:offlineStorage,
  onHome:() => openLearnHome({ historyMode:"replace", startTour:true }),
  onComplete:() => { pendingAccountRoute = null; },
}) : null;
const visitorFlowController = createVisitorFlow({
  container: elements.visitorFlowRoot,
  service: productService,
  fullPalestineAvailable,
  onNavigate(flow, options) {
    openVisitorFlow(flow, options);
  },
  onHome(options) {
    openLearnHome(options);
  },
  onAccountRegistered:() => rockyTour?.arm(),
  onAccountCreated:rockyTour ? () => rockyTour.start() : undefined,
});

function openLearnHome({ historyMode = "push", startTour = false } = {}) {
  if (pendingAccountRoute && !startTour && productService.getAccountType() !== "guest") {
    const route = pendingAccountRoute;
    pendingAccountRoute = null;
    writeRoute(route, "replace");
    applyCurrentRoute();
    return;
  }
  authHeader.update();
  const learnItem = elements.navigationItems.find(
    (item) => item.dataset.page === "learn",
  );
  selectPage(learnItem, { historyMode });
}

function openVisitorFlow(flow, { historyMode = "push", focus = true } = {}) {
  viewLifecycle.begin();
  subjectLearning.reset();
  elements.lessonContent.replaceChildren();
  elements.lessonContent.removeAttribute("aria-busy");
  updateNavigation(null);
  elements.main.classList.remove("coming-mode", "lesson-mode");
  elements.comingSoon.classList.remove("is-visible");
  elements.lessonView.classList.remove("is-visible");
  writeRoute({ flow }, historyMode);
  visitorFlowController.show(flow, { focus });
  window.scrollTo({
    top: 0,
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
}

function showContentView({ animate = true } = {}) {
  elements.courseUnits.dataset.page = "learn";
  visitorFlowController.hide();
  elements.main.classList.remove("coming-mode");
  elements.main.classList.add("lesson-mode");
  elements.comingSoon.classList.remove("is-visible");
  elements.lessonView.classList.add("is-visible");
  animateView(elements.lessonView, { animate });
}

function setViewMode(view = null) {
  const isSubject = view === "subject";
  elements.lessonShell.classList.toggle("lesson-shell--subject", isSubject);
  if (!isSubject) delete elements.lessonShell.dataset.subject;
}

const subjectLearning = createSubjectLearningController({
  canStudy:key => subjectAvailable(key?.subjectId) && (offlineGate?.checkStudy(key) ?? true),
  resourceStore,
  elements,
  productService,
  progressStore,
  appTitle: APP_TITLE,
  onboardingTour:rockyTour,
  questionFeedback,
  viewLifecycle,
  setViewMode,
  showContentView,
  writeRoute,
  onRequireAccount: (flow) => openVisitorFlow(flow),
  onComingSoon: () => comingSoonToast.show(),
  onExitRatedQuestions:() => selectPage(getPageTarget("rated-questions"), { historyMode:"replace" }),
  onReturnHome:() => selectPage(getPageTarget("learn"), { historyMode:"replace" }),
  onReturnToRoadmap({ subjectId, lessonId, partId, explainAccess }) {
    if (pendingMapReturn) return true;
    if (window.history.state?.subjectMapBehind !== subjectId) return false;
    pendingMapReturn = explainAccess ? { subjectId, lessonId, partId } : true;
    window.history.back();
    return true;
  },
});

function updateNavigation(selectedItem) {
  elements.navigationItems.forEach((item) => {
    const isActive = item === selectedItem;
    item.classList.toggle("active", isActive);
    if (isActive) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
}

function getPageTarget(page) {
  return (
    elements.navigationItems.find((item) => item.dataset.page === page) || {
      dataset: { page },
    }
  );
}

function selectPage(
  selectedItem,
  { historyMode = "push", restorePath = false } = {},
) {
  if (productService.getAccountType() === "guest") {
    openVisitorFlow("entry", { historyMode:"replace" });
    return;
  }
  const page = selectedItem.dataset.page;
  // Preserve existing More bookmarks while unfinished navigation shows feedback.
  if (!isUnlockedPage(page) && historyMode !== "none") {
    comingSoonToast.show();
    return;
  }
  authHeader.update();
  visitorFlowController.hide();
  const operation = viewLifecycle.begin();
  elements.lessonContent.replaceChildren();
  elements.lessonContent.removeAttribute("aria-busy");
  const isLearnPage = page === "learn";
  const isSubjectsPage = isLearnPage || page === "rated-questions";
  elements.courseUnits.dataset.page = page;
  const selection = productService.getVisitorSelection();
  const subjectMap = elements.courseUnits.querySelector(".subject-map")?.dataset;
  if (isSubjectsPage && (page === "rated-questions" || subjectMap?.catalog !== page
    || subjectMap.path !== (selection?.path || "scientific") || subjectMap.curriculum !== (selection?.curriculum || "gaza"))) {
    renderCourseMap(elements.courseUnits, {
      ratedQuestions:page === "rated-questions",
      snapshot:productService.getLearnerHomeSnapshot(),
      questionFeedback,
      selection,
    });
  }
  if (page === "rated-questions") {
    const owner = productService.getLearnerProgressOwner();
    const updateRatings = () => {
      if (operation.isCurrent() && owner === productService.getLearnerProgressOwner())
        updateRatedSubjectCards(elements.courseUnits,questionFeedback);
    };
    const refreshRatings = () => { void questionFeedback.ready({signal:operation.signal}).then(updateRatings); };
    operation.add(questionFeedback.subscribe(updateRatings));
    refreshRatings();
  }
  const isCourseVisible = !elements.main.classList.contains("lesson-mode") &&
    !elements.main.classList.contains("coming-mode");
  if (historyMode === "push" && !isLearnPage && isCourseVisible)
    pathScrollPosition = window.scrollY;
  subjectLearning.reset();
  document.title = APP_TITLE;
  const routeChanged = writeRoute({ page }, historyMode);
  updateNavigation(selectedItem);
  elements.main.classList.toggle("coming-mode", !isSubjectsPage);
  elements.main.classList.remove("lesson-mode");
  elements.comingSoon.classList.toggle("is-visible", !isSubjectsPage);
  elements.lessonView.classList.remove("is-visible");
  setViewMode();
  animateView(isSubjectsPage ? elements.courseUnits : elements.comingSoon, { animate:!isSubjectsPage });
  // Subject artwork loads in place; navigation and controls never wait for images.
  if (
    isSubjectsPage &&
    (restorePath || (historyMode === "push" && routeChanged))
  ) {
    window.requestAnimationFrame(() =>
      window.scrollTo({ top: isLearnPage ? pathScrollPosition : 0, behavior: "auto" }),
    );
  }
}

function closeLesson() {
  const subjectState = subjectLearning.getState();
  if (subjectLearning.returnToRoadmap()) return;
  viewLifecycle.begin();
  elements.main.classList.remove("lesson-mode");
  elements.lessonView.classList.remove("is-visible");
  setViewMode();
  elements.lessonContent.replaceChildren();
  elements.lessonContent.removeAttribute("aria-busy");
  subjectLearning.reset();
  document.title = APP_TITLE;
  selectPage(getPageTarget(subjectState.rating ? "rated-questions" : "learn"), { historyMode:"replace" });
  animateView(elements.courseUnits);
  const returnScrollPosition = subjectState.subjectId
    ? subjectState.pathScrollPosition
    : pathScrollPosition;
  window.scrollTo({
    top: returnScrollPosition,
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
  const returnTarget =
    subjectState.opener || elements.navigationItems[0];
  window.requestAnimationFrame(() =>
    returnTarget?.focus({ preventScroll: true }),
  );
}
function applyCurrentRoute({ restorePath = false } = {}) {
  const mapExplanation = typeof pendingMapReturn === "object" ? pendingMapReturn : null;
  pendingMapReturn = false;
  const route = readRoute(window.location.search);
  if (!subjectAvailable(route.subject)) {
    selectPage(getPageTarget("learn"), { historyMode:"replace" });
    return;
  }
  if (route.flow === "entry" && productService.getAccountType() !== "guest") {
    selectPage(getPageTarget("learn"), { historyMode:"replace" });
    return;
  }
  if (route.flow) {
    openVisitorFlow(route.flow, { historyMode: "none", focus: true });
    return;
  }
  if (productService.getAccountType() === "guest") {
    pendingAccountRoute = route;
    openVisitorFlow("entry", { historyMode:"none", focus:true });
    return;
  }
  if (route.page !== "learn" && !route.subject) {
    selectPage(getPageTarget(route.page), { historyMode: "none", restorePath });
    return;
  }
  if (route.subject) {
    updateNavigation(getPageTarget(route.page));
    subjectLearning.openSubject(route.subject, null, {
      historyMode: "none",
      focusContent: true,
      lessonId:route.lesson,
      partId:route.part,
      reviewStepId:route.question,
      rating:route.rating || null,
      restoreMap:restorePath && !route.lesson && subjectLearning.getState().subjectId === route.subject,
      explainPart:mapExplanation?.subjectId === route.subject ? mapExplanation : null,
    });
    return;
  }
  selectPage(elements.navigationItems[0], { historyMode: "none", restorePath });
}

elements.lessonBackButton.addEventListener("click", closeLesson);
elements.navigationItems.forEach((item) =>
  item.addEventListener("click", () => selectPage(item)),
);
elements.courseUnits.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const ratedTrigger = event.target.closest("[data-rated-subject]");
  if (ratedTrigger instanceof HTMLButtonElement) {
    updateNavigation(getPageTarget("rated-questions"));
    subjectLearning.openFromCard(ratedTrigger.dataset.ratedSubject,ratedTrigger,{rating:ratedTrigger.dataset.rating || "easy"});
    return;
  }
  const subjectTrigger = event.target.closest("[data-subject]");
  if (subjectTrigger instanceof HTMLButtonElement && !subjectTrigger.disabled) {
    updateNavigation(getPageTarget("learn"));
    subjectLearning.openFromCard(
      subjectTrigger.dataset.subject,
      subjectTrigger,
    );
  }
});

window.addEventListener("popstate", () =>
  applyCurrentRoute({ restorePath: true }),
);
let subjectOwner = productService.getLearnerProgressOwner();
productService.subscribe(() => {
  const owner = productService.getLearnerProgressOwner();
  if (owner === subjectOwner) return;
  subjectOwner = owner;
  if (productService.getAccountType() === "guest") {
    pendingAccountRoute = null;
    openVisitorFlow("entry", { historyMode:"replace" });
    return;
  }
  // A part link always restores the current account's own progress and gates.
  if (readRoute(window.location.search).subject) applyCurrentRoute();
});
window.history.replaceState(
  { ...(window.history.state || {}), fullStackQuest: true },
  "",
  createRouteUrl(window.location.href, readRoute(window.location.search)),
);
applyCurrentRoute();
rockyTour?.resume();
