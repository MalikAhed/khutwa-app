import { filterRatedRoadmap, getRatedSubjectQuestions } from "../domain/question-ratings.js";
import { mountRatedQuestionToggle } from "./rated-questions.js";
import { getCourseSubject } from "../data/course.js";
import { getCurrentSubjectRoadmap, getSubjectRoadmap } from "../data/subject-roadmaps.js";
import { isCurriculumQuestionHidden, publishedPartLocation } from "../data/curriculum-visibility.js";
import { resolveDuplicateQuestionLink } from "../data/question-duplicates.js";
import { isOutsideGazaMath, resolveMovedMathLink } from "../data/lessons/outside-gaza/math-roadmaps.js";
import { resolveLegacyTextbookLink } from "../data/lessons/outside-gaza/textbook-practice.js";
import { getPartQuestionIds as getPublishedPartQuestionIds } from "../domain/question-rewards.js";
import { getIctPartQuestionIds } from "../data/lessons/ict/question-index.js";
import { getSubjectPartAccess } from "../domain/subject-access.js";
import { escapeHtml } from "../lib/dom.js";
import { renderLessonError, renderLessonLoading } from "./lesson/status.js";
import { mountSubjectRoadmap } from "./subject-roadmap.js";
import { getShellViewportBounds } from "./app-shell.js";
import { mountEnergyDepletion } from "./energy-depletion.js";
import { QUESTION_NAVIGATION_LIMIT_ENABLED } from "../domain/learner-resources.js";
import { hasFreeLessonPractice, QUESTION_JUMPS_REQUIRE_SUPER } from '../domain/free-practice.js';
import { prioritizeInteraction, prioritizeLesson } from "../app/background-loading.js";


export function createSubjectLearningController({
  canStudy = () => true,
  elements,
  productService,
  progressStore,
  resourceStore,
  onboardingTour,
  questionFeedback,
  appTitle,
  viewLifecycle,
  setViewMode,
  showContentView,
  writeRoute,
  onRequireAccount,
  onComingSoon,
  onReturnToRoadmap,
  onReturnHome,
}) {
  const progressContext = () => ({ ownerId:productService.getLearnerProgressOwner(), store:progressStore });
  let selectedPartId = null;
  let mapScrollPosition = 0;
  let subjectId = null;
  let lessonId = null;
  let opener = null;
  let pathScrollPosition = 0;
  let reviewUnitId = null;
  let rating = null;
  // Display preferences stay separate from canonical question/progress records.
  const mathFilters = new Map();
  const mathFilterKey = (owner, subject, lesson) => JSON.stringify([owner, subject, lesson]);
  const requiresAccount = () => productService.getAccountType() === "guest";

  function reset() {
    rating = null;
    mathFilters.clear();
    reviewUnitId = null;
    selectedPartId = null;
    subjectId = null;
    lessonId = null;
    opener = null;
  }

  function getState() {
    return Object.freeze({ subjectId, lessonId, partId:selectedPartId, opener, pathScrollPosition, rating });
  }

  function showLoading(title, subject, view = null) {
    setViewMode(view);
    elements.lessonShell.dataset.subject = subject;
    elements.lessonTitle.textContent = title;
    elements.lessonStatus.hidden = true;
    renderLessonLoading(elements.lessonContent);
    showContentView({ animate:false });
    window.scrollTo({ top:0, behavior:"auto" });
  }

  async function openSubject(
    nextSubjectId,
    nextOpener = null,
    { historyMode = "push", focusContent = false, restoreMap = false, lessonId:targetLessonId = null, partId:targetPartId = null, reviewStepId = null, explainPart = null, rating:targetRating = null } = {},
  ) {
    if (requiresAccount()) return onRequireAccount("register");
    const subject = getCourseSubject(nextSubjectId);
    if (!subject || !canStudy({subjectId:subject.id,lessonId:targetLessonId})) return;
    if (targetLessonId === "course-introduction" && nextSubjectId === "ict") {
      targetLessonId = "database-management";
      targetPartId = "access-basics";
      historyMode = "replace";
    }
    rating = targetRating;
    if (targetLessonId && targetPartId) {
      return openLesson({ subjectId:subject.id, lessonId:targetLessonId, partId:targetPartId, reviewStepId, historyMode });
    }
    const operation = viewLifecycle.begin();
    if (nextOpener) {
      opener = nextOpener;
      pathScrollPosition = window.scrollY;
    }
    if (subjectId !== subject.id) reviewUnitId = null;
    subjectId = subject.id;
    lessonId = null;
    writeRoute({ subject:subject.id,...(rating ? {page:"rated-questions",rating} : {}) }, historyMode);
    const roadmap = getCurrentSubjectRoadmap(subject.id);
    const { ownerId, store } = progressContext();
    // Returning to a roadmap uses the already loaded local progress/preferences.
    // Never leave a dismantled question on screen while awaiting remote ratings.
    if (store.getSaveState(ownerId) === "loading" || rating && !restoreMap) {
      const release = prioritizeInteraction({ signal:operation.signal });
      showLoading("", subject.id, "subject");
      try {
        await Promise.all([store.ready(ownerId), rating && !restoreMap ? questionFeedback?.ready?.({ signal:operation.signal, maxAge:30000 }) : null]);
      } finally { release(); }
      if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) return;
    }
    if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) return;
    setViewMode("subject");
    elements.lessonShell.dataset.subject = subject.id;
    elements.lessonTitle.textContent = subject.name;
    elements.lessonStatus.textContent = rating ? "أسئلتي المقيّمة" : "مسار المادة";
    elements.lessonContent.removeAttribute("aria-busy");
    const ratedQuestions = rating ? getRatedSubjectQuestions(subject.id,questionFeedback) : [];
    const displayedRoadmap = rating && roadmap ? filterRatedRoadmap(roadmap,ratedQuestions,rating) : roadmap;
    let mountedRoadmap = null;
    if (roadmap) {
      const getPartQuestionIds = subject.id === "ict"
        ? (_lesson, part) => part.questionIds ?? getIctPartQuestionIds(part.id)
        : roadmap.questionsOnly ? (_lesson, part) => part.questionIds || [] : undefined;
      if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) return;
      mountedRoadmap = mountSubjectRoadmap({
          container: elements.lessonContent,
          roadmap:displayedRoadmap,
          onComingSoon,
          getPartQuestionIds,
          initialReviewUnit:reviewUnitId,
          onReviewTabChange:(unitId) => { reviewUnitId = unitId; },
          getPartProgress: (lesson, part) => {
            const key = { ownerId, ...publishedPartLocation(subject.id, lesson, part) };
            return rating ? store.getRatedProgress(key, rating) : { ...store.get(key), review:store.getReview(key) };
          },
          getPartReview: (lesson, part) => {
            const key = publishedPartLocation(subject.id, lesson, part);
            return store.getReview({ ownerId, ...key })
              .filter(item => (!getPartQuestionIds || getPartQuestionIds(lesson, part).includes(item.stepId))
              && !isCurriculumQuestionHidden(item.stepId, subject.id, lesson.id, part.id)
              && !questionFeedback?.isHidden({ ...key,stepId:item.stepId }));
          },
          isLessonLocked: requiresAccount,
          onRequireAccount,
          onStartLesson({
            lessonId: nextLessonId,
            lessonLabel,
            partId,
            reviewStepId,
          }) {
            mapScrollPosition = window.scrollY;
            selectedPartId = partId;
            void openLesson({
              subjectId: subject.id,
              lessonId: nextLessonId,
              lessonLabel,
              partId,
              reviewStepId,
            });
          },
        });
      operation.add(mountedRoadmap.destroy);
    } else
      elements.lessonContent.innerHTML = `<section class="subject-status-view" data-subject="${escapeHtml(subject.id)}" aria-labelledby="subject-status-title"><p>${escapeHtml(subject.name)}</p><h1 id="subject-status-title">قيد الإعداد</h1><p class="subject-status-message">نعمل حاليًا على إعداد محتوى هذه المادة.</p></section>`;
    if (rating) mountRatedQuestionToggle(elements.lessonContent, {
      questions:ratedQuestions,rating,signal:operation.signal,
      onChange:async nextRating => {
        await openSubject(subject.id,null,{rating:nextRating});
        if (subjectId === subject.id && rating === nextRating && !lessonId)
          elements.lessonContent.querySelector(`[data-rated-filter="${nextRating}"]`)?.focus({ preventScroll:true });
      },
    });
    document.title = `${subject.name} · ${appTitle}`;
    showContentView();
    if (rating && nextOpener?.matches('[data-rated-subject]')) {
      onboardingTour?.lessonEvent({ type:'rated-subject', target:elements.lessonContent.querySelector('.rated-question-toggle') });
    }
    window.scrollTo({
      top: restoreMap ? mapScrollPosition : 0,
      behavior:"auto",
    });
    if (restoreMap) {
      const selected = reviewUnitId ? elements.lessonContent.querySelector('.roadmap-review-panel:not([hidden])') : [
        ...elements.lessonContent.querySelectorAll("[data-roadmap-part]"),
      ].find((button) => button.dataset.roadmapPart === selectedPartId);
      (selected || elements.lessonContent).focus({ preventScroll: true });
      const frame = requestAnimationFrame(() => {
        if (!operation.isCurrent() || !selected || document.activeElement !== selected) return;
        const bounds = getShellViewportBounds();
        const rect = selected.getBoundingClientRect();
        if (rect.top < bounds.top || rect.bottom > bounds.bottom || rect.left < bounds.left || rect.right > bounds.right)
          selected.scrollIntoView({ block:"center", behavior:"instant" });
      });
      operation.add(() => cancelAnimationFrame(frame));
    } else if (nextOpener || focusContent)
      elements.lessonContent.focus({ preventScroll: true });
    if (explainPart && mountedRoadmap) {
      const frame = requestAnimationFrame(() => {
        if (operation.isCurrent()) mountedRoadmap.openPart(explainPart);
      });
      operation.add(() => cancelAnimationFrame(frame));
    }
    return mountedRoadmap;
  }

  function openFromCard(nextSubjectId, nextOpener, options) {
    openSubject(nextSubjectId, nextOpener, options);
  }


  async function openLesson({
    subjectId: nextSubjectId,
    lessonId: nextLessonId,
    lessonLabel,
    partId,
    reviewStepId,
    historyMode = "push",
  }) {
    if (requiresAccount()) return onRequireAccount("register");
    const bookmark = { subjectId:nextSubjectId, lessonId:nextLessonId, partId, stepId:reviewStepId };
    const legacy = resolveDuplicateQuestionLink(bookmark)
      || (isOutsideGazaMath(nextSubjectId) ? resolveMovedMathLink(bookmark) : resolveLegacyTextbookLink(bookmark));
    if (legacy) {
      nextSubjectId = legacy.subjectId;
      nextLessonId = legacy.lessonId;
      partId = legacy.partId;
      reviewStepId = legacy.stepId || reviewStepId;
      historyMode = "replace";
    }
    if (!canStudy({subjectId:nextSubjectId,lessonId:nextLessonId})) return;
    const activeRoadmap = getCurrentSubjectRoadmap(nextSubjectId);
    const destination = { lessonId:nextLessonId, partId };
    const activeTarget = getSubjectPartAccess(activeRoadmap, destination);
    const roadmap = !activeTarget && isOutsideGazaMath(nextSubjectId) ? getSubjectRoadmap(nextSubjectId) : activeRoadmap;
    const target = activeTarget || getSubjectPartAccess(roadmap, destination);
    if (!target) return openSubject(nextSubjectId, null, { historyMode:"replace", focusContent:true });
    const hiddenInLesson = stepId => isCurriculumQuestionHidden(stepId, nextSubjectId, nextLessonId);
    if (hiddenInLesson(reviewStepId)) {
      reviewStepId = null;
      historyMode = "replace";
    }
    const operation = viewLifecycle.begin();
    const { ownerId, store } = progressContext();
    const reference = lessonLabel || target.part.label;
    const releaseLoading = prioritizeLesson(nextSubjectId, nextLessonId, { signal:operation.signal });
    subjectId = nextSubjectId;
    lessonId = nextLessonId;
    selectedPartId = partId;
    writeRoute({ subject:nextSubjectId, lesson:nextLessonId, part:partId, ...(reviewStepId ? { question:reviewStepId } : {}),...(rating ? {page:"rated-questions",rating} : {}) }, historyMode);
    showLoading(reference, nextSubjectId);

    const load = async () => {
      try {
        const { loadSubjectLesson, loadSubjectLessonPart } = await import("../data/lessons/subject-lesson-registry.js");
        if (!operation.isCurrent()) return;
        // Fetch independent dependencies together, without serial network rounds.
        const [lesson, { renderLesson }] = await Promise.all([
          loadSubjectLesson(nextSubjectId, nextLessonId),
          import("./lesson-view.js"),
          store.ready(ownerId),
          questionFeedback?.ready?.({ signal:operation.signal, maxAge:30000 }),
        ]);
        if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) return;
        const requestedLocation = publishedPartLocation(nextSubjectId, target.lesson, target.part);
        if (reviewStepId && questionFeedback?.isHidden({ ...requestedLocation,stepId:reviewStepId })) {
          returnToRoadmap();
          return;
        }
        const access = getSubjectPartAccess(roadmap, {
          lessonId:nextLessonId, partId,
          getPartProgress:(lesson, part) => store.get({ ownerId, ...publishedPartLocation(nextSubjectId, lesson, part) }),
          accountRequired:requiresAccount(),
        });
        if (!["available", "in-progress", "completed"].includes(access.state)) {
          if (onReturnToRoadmap?.({ subjectId:nextSubjectId, lessonId:nextLessonId, partId, explainAccess:true })) return;
          const map = await openSubject(nextSubjectId, null, { historyMode:"replace", focusContent:true, restoreMap:true });
          if (subjectId === nextSubjectId && lessonId === null) map?.openPart({ lessonId:nextLessonId, partId });
          return;
        }
        // Old review URLs still open their part after source exercises replace
        // retired practice. Historical answers stay stored, not silently relabelled.
        if (reviewStepId && !lesson?.steps.some(step => step.id === reviewStepId)) reviewStepId = null;
        const recordKey = { ownerId, ...requestedLocation };
        const demoMode = Boolean(onboardingTour?.isDemo());
        // Keep each question in its published part record while displaying one full lesson.
        const partLessons = await Promise.all(target.lesson.parts.map(async part => ({
          part, location:publishedPartLocation(nextSubjectId, target.lesson, part),
          lesson:await loadSubjectLessonPart(nextSubjectId, nextLessonId, part.id),
        })));
        if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) return;
        const isFilterSubject = nextSubjectId === "mathematics" || nextSubjectId === "mathematics-2" || nextSubjectId === "physics";
        const mathFilterLessons = (scope) => {
          if (scope === "lesson") return [target.lesson];
          if (scope === "unit") {
            return roadmap.units.find(unit => unit.lessons.some(item => item.id === nextLessonId))?.lessons.filter(item => !item.hidden) || [target.lesson];
          }
          return roadmap.units.flatMap(unit => unit.lessons).filter(item => !item.hidden);
        };
        const mathFilterCatalog = async (scope) => {
          if (!isFilterSubject) return [];
          const { compileLessonMarkdown } = await import("../markdown/lesson-model.js");
          const scopeLessons = mathFilterLessons(scope);
          const loadedLessons = await Promise.all(scopeLessons.map(async item => ({
            item,
            lesson:item.id === nextLessonId ? lesson : await loadSubjectLesson(nextSubjectId, item.id),
          })));
          return loadedLessons.flatMap(({ item, lesson:loadedLesson }) => {
            const partByQuestion = new Map((item.parts || []).flatMap(part => (part.questionIds || []).map(id => [id, part])));
            return compileLessonMarkdown(loadedLesson.authoringSource).parsed.steps
              .filter(step => step.type !== "markdown" && !isCurriculumQuestionHidden(step.id, nextSubjectId, item.id)
                && !questionFeedback?.isHidden({ subjectId:nextSubjectId,stepId:step.id }))
              .map(step => {
                const part = partByQuestion.get(step.id);
                return {
                  step,
                  stepId:step.id,
                  subjectId:nextSubjectId,
                  lessonId:item.id,
                  partId:part?.id || item.parts?.[0]?.id || partId,
                  lessonLabel:item.label,
                };
              });
          });
        };
        const questionKeys = new Map(partLessons.flatMap(({ location, lesson }) => lesson.steps.map(step => [step.id, { ...location, stepId:step.id }])));
        const sourceKey = stepId => questionKeys.get(stepId) || { subjectId:nextSubjectId, lessonId:nextLessonId, partId, stepId };
        const records = partLessons.map(({ location }) => {
          const key = { ownerId, ...location };
          return { ...store.get(key), review:store.getReview(key) };
        });
        const ratedRecords = rating ? partLessons.map(({ location }) => store.getRatedProgress({ ownerId, ...location }, rating)) : [];
        const visibleLessonSteps = lesson.steps.filter(step => !hiddenInLesson(step.id));
        const saved = {
          completedStepIds:records.flatMap(record => record.completedStepIds),
          completed:visibleLessonSteps.every(step => records.some(record => record.completedStepIds.includes(step.id))),
        };
        const totalParts = roadmap.units.flatMap((unit) => unit.lessons)
          .flatMap((lesson) => lesson.parts || []).length;
        const outcomeKey = { ...recordKey, totalParts };
        const currentOutcome = () => {
          const outcome = store.getOutcome(outcomeKey);
          const home = store.getHomeLearning(ownerId, [roadmap]);
          return { ...outcome, levelTotalXp:home.totalXp, progress:home.progress, completed:home.requiredLessonsCompleted, totalParts:home.curriculumLessonsTotal,
            completedQuestions:home.currentQuestionsSolved, totalQuestions:home.currentQuestionsTotal,
            lessonShare:home.currentQuestionsTotal ? Math.round(visibleLessonSteps.length / home.currentQuestionsTotal * 100) : undefined };
        };
        const before = currentOutcome();
        const sessionGemUpdates = new Set();
        let energyDepletion;
        const outcome = () => {
          const after = currentOutcome();
          const result = {
            ...after,
            xpGain: after.totalXp - before.totalXp,
            gemGain:[...sessionGemUpdates].reduce((total,id) => total + (resourceStore?.getGemReward?.(ownerId,id) || 0),0),
            progressGain: after.progress - before.progress,
            streakGain: Math.max(0, after.streak - before.streak),
            alreadyCompleted:saved.completed,
          };
          return result;
        };
        // Commit the lesson chrome and question together after dependencies load.
        setViewMode();
        elements.lessonContent.setAttribute("aria-busy", "false");
        elements.lessonShell.dataset.subject = nextSubjectId;
        elements.lessonTitle.textContent = lesson?.title || reference;
        elements.lessonStatus.textContent = lesson ? "درس منشور" : "قيد التقدم";
        elements.lessonStatus.hidden = true;
        const rendered = renderLesson(
          elements.lessonContent,
          reference,
          lesson,
          {
            isLessonPart: true,
            demoMode,
            onReturnHome,
            initialQuestionId:!demoMode && !reviewStepId ? resourceStore?.getNavigationCursor(ownerId,{subjectId:nextSubjectId,lessonId:nextLessonId}) : undefined,
            getNavigationStatus:QUESTION_NAVIGATION_LIMIT_ENABLED && resourceStore ? () => ({remaining:resourceStore.get(ownerId,{subjectId:nextSubjectId,lessonId:nextLessonId}).navigationRemaining ?? 5,unlimited:resourceStore.get(ownerId,{subjectId:nextSubjectId,lessonId:nextLessonId}).unlimited}) : undefined,
            subscribeNavigation:QUESTION_NAVIGATION_LIMIT_ENABLED ? resourceStore?.subscribe : undefined,
            beforeQuestionNavigation:(QUESTION_NAVIGATION_LIMIT_ENABLED || QUESTION_JUMPS_REQUIRE_SUPER) && !demoMode && resourceStore ? async (id,options) => {
              if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) throw new Error('The active learner changed.');
              const key = sourceKey(id);
              const solved = store.getReview({ ...key, ownerId }).some(item => item.stepId === id && item.solved);
              try { await resourceStore.navigate(ownerId,key,{ ...options, solved }); }
              catch (error) {
                if (operation.isCurrent() && ['navigation-limit','super-required'].includes(error.code)) energyDepletion?.show('navigation');
                else if (operation.isCurrent() && error.code === 'connection-required') energyDepletion?.show('connection');
                throw error;
              }
              if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) throw new Error('The active learner changed.');
            } : undefined,
            questionFilterIds:rating ? getRatedSubjectQuestions(nextSubjectId,questionFeedback).filter(question => question.lessonId === nextLessonId && question.rating === rating).map(question => question.stepId) : undefined,
            onLessonEvent:event => {
              if (operation.isCurrent() && ownerId === productService.getLearnerProgressOwner()) onboardingTour?.lessonEvent(event);
            },
            deferDailyStreak:outcome => operation.isCurrent() && ownerId === productService.getLearnerProgressOwner() && (onboardingTour?.deferStreak(outcome) || false),
            getQuestionExplanation:resourceStore ? step => {
              const key = sourceKey(step.id);
              return {
                isUnlocked:() => resourceStore.hasExplanation(ownerId,key),
                isIncluded:() => resourceStore.get(ownerId,key).unlimited || hasFreeLessonPractice(key),
                isFree:() => hasFreeLessonPractice(key),
                subscribe:resourceStore.subscribe,
                unlock:async ({signal}) => {
                  if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) throw new Error("The active learner changed.");
                  let result;
                  try { result = await resourceStore.unlockExplanation(ownerId,key,{signal,step}); }
                  catch (error) {
                    if (operation.isCurrent() && error.code === 'insufficient-gems') energyDepletion?.show('gems');
                    throw error;
                  }
                  if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) throw new Error("The active learner changed.");
                  return result;
                },
              };
            } : undefined,
            getQuestionFeedback:(stepId) => {
              const key = sourceKey(stepId);
              return {
                subscribe:questionFeedback?.subscribe,
                isHidden:() => hiddenInLesson(stepId) || questionFeedback?.isHidden(key) || false,
                hide:(options) => questionFeedback?.hide(key,options),
                getRating:() => questionFeedback?.getRating(key),
                saveRating:(rating,options) => questionFeedback?.saveRating(key,rating,options),
                report:(reason,details,options) => questionFeedback?.report(key,reason,details,options),
              };
            },
            getCompletionOutcome: outcome,
            subscribeRewards:resourceStore?.subscribe,
            onExitLesson: returnToRoadmap,
            onFinishLesson: returnToRoadmap,
            reviewStepId,
            onReviewComplete: returnToRoadmap,
            beforeAnswer:async stepId => {
              if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) return "انتهت جلسة التعلّم.";
              let connectionRequired = false;
              const practiceKey = sourceKey(stepId);
              const blocked = await resourceStore?.checkAnswerAccess(ownerId, { signal:operation.signal, key:practiceKey,
                onConnectionRequired:() => {connectionRequired = true;} });
              if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) return "انتهت جلسة التعلّم.";
              if (blocked) {
                if (connectionRequired) energyDepletion?.show('connection');
                else if (resourceStore.get(ownerId).energy === 0) energyDepletion?.show('energy');
                return blocked;
              }
              const balance = resourceStore?.get(ownerId,practiceKey);
              if (!balance || balance.unlimited || hasFreeLessonPractice(practiceKey) || balance.energy > 0) return;
              energyDepletion?.show();
              return "نفدت طاقة اليوم. تتجدد طاقتك اليومية عند منتصف الليل بتوقيت فلسطين. اتصل بالإنترنت لتأكيد الرصيد الجديد.";
            },
            onAnswer: async ({ stepId, correct, reviewing = false }) => {
              if (typeof correct === "boolean" && !demoMode) {
                void questionFeedback?.saveRating(sourceKey(stepId), correct ? "easy" : "hard", { automatic:true }).catch(() => {});
              }
              const result = await store.recordAnswer({
                ownerId,
                ...sourceKey(stepId),
                correct,
                ...(rating ? { rating } : {}),
                reviewing: reviewing || Boolean(rating) || stepId === reviewStepId,
              });
              if (result.updateId) sessionGemUpdates.add(result.updateId);
              return result;
            },
            getMathFilterCatalog:!rating && isFilterSubject ? mathFilterCatalog : undefined,
            mathFilterState:mathFilters.get(mathFilterKey(ownerId, nextSubjectId, nextLessonId)),
            onMathFilterApply: ({ scope, result, enabled }) => {
              if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) return;
              for (const item of mathFilterLessons(scope)) {
                const key = mathFilterKey(ownerId, nextSubjectId, item.id);
                if (enabled) {
                  mathFilters.set(key, { scope, stepIds:result.questions.filter(entry => entry.lessonId === item.id).map(entry => entry.stepId) });
                } else mathFilters.delete(key);
              }
              return mathFilters.get(mathFilterKey(ownerId, nextSubjectId, nextLessonId))?.stepIds;
            },
            progress: {
              completedStepIds: demoMode ? [] : rating ? ratedRecords.flatMap(record => record.completedStepIds) : saved.completedStepIds,
              attemptedStepIds: demoMode ? [] : (rating ? ratedRecords : records).flatMap(record => record.review.map(item => item.stepId)),
              mistakeStepIds: demoMode || rating ? [] : records.flatMap(record => record.review.filter(item => item.misses > 0).map(item => item.stepId)),
              completedAt: null,
            },
            async onProgress({ completedStepIds }) {
              if (reviewStepId) return;
              if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) return;
              const completedIds = new Set(completedStepIds);
              for (const { part, location, lesson:partLesson } of partLessons) {
                const stepIds = part.source ? getPublishedPartQuestionIds(location) : partLesson.steps.map(step => step.id);
                const key = { ownerId, ...location };
                const previous = store.get(key);
                const completed = rating || part.source ? new Set([...previous.completedStepIds,...completedIds]) : completedIds;
                const done = stepIds.filter(id => completed.has(id));
                if (!done.length || done.every(id => previous.completedStepIds.includes(id)) && (previous.completed || done.length < stepIds.length)) continue;
                if (!operation.isCurrent() || ownerId !== productService.getLearnerProgressOwner()) return;
                await store.record({ ...key, stepIds,
                  completedStepIds:done, isComplete:done.length === stepIds.length });
              }
            },
          },
        );
        operation.add(rendered.destroy);
        if (resourceStore) {
          energyDepletion = mountEnergyDepletion({ resourceStore, ownerId, learnerName:productService.getLearnerDisplayName(), selection:productService.getVisitorSelection(), studyKey:{subjectId:nextSubjectId,lessonId:nextLessonId}, signal:operation.signal, returnFocus:elements.lessonContent, onReturnHome,
            getSubscriptionContact:productService.getSubscriptionContact,
            autoShowEmpty:!hasFreeLessonPractice({ subjectId:nextSubjectId, lessonId:nextLessonId }) && !hasFreeLessonPractice(recordKey),
            onReturnToSubject:() => returnToRoadmap() });
          operation.add(energyDepletion.destroy);
        }
        showContentView();
        window.scrollTo({ top:0, behavior:"auto" });
        document.title = `${lesson?.title || "الدرس غير متاح"} · ${appTitle}`;
        elements.lessonContent.focus({ preventScroll: true });
      } catch (error) {
        if (!operation.isCurrent()) return;
        console.error("The subject lesson could not be loaded.", error);
        setViewMode();
        elements.lessonContent.setAttribute("aria-busy", "false");
        elements.lessonTitle.textContent = "";
        elements.lessonStatus.hidden = true;
        const rendered = renderLessonError(
          elements.lessonContent,
          reference,
          load,
        );
        operation.add(rendered.destroy);
        showContentView({ animate:false });
        window.scrollTo({ top:0, behavior:"auto" });
        document.title = rendered.title;
        elements.lessonContent.focus({ preventScroll: true });
      }
    };
    try { await load(); }
    finally { releaseLoading(); }
  }

  function returnToRoadmap() {
    if (!subjectId || !lessonId) return false;
    if (onReturnToRoadmap?.({ subjectId })) return true;
    openSubject(subjectId, null, {
      historyMode: "replace",
      focusContent: true,
      restoreMap: true,
      rating,
    });
    return true;
  }

  return Object.freeze({
    getState,
    openFromCard,
    openSubject,
    reset,
    returnToRoadmap,
  });
}
