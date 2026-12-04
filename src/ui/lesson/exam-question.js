import { replaceQuestionShell } from "./question-shell.js";
import { escapeHtml, prefersReducedMotion } from "../../lib/dom.js";
import { renderMarkdownDocument, renderLessonInline, mountMarkdownFeatures } from "../../markdown/renderer.js";
import { renderTemplateShell, renderTemplateFooter, renderTemplateScrollIndicators, mountTemplateScrollIndicator } from "../template-shell.js";
import { mountQuestionRating, renderQuestionRatingControls } from "../question-rating.js";
import { highlightEnglishText } from "./english-text.js";
import { mountSummaryScans } from "./summary-scans.js";
import { renderQuestionHeader, spaceWorkedEquations, usesWesternLessonNotation } from "./shared.js";

function layoutWrittenPrompt(source) {
  let text = source.trim();
  if (/(?:^|\s)1[.)]\s+/.test(text) && /(?:^|\s)2[.)]\s+/.test(text)) {
    text = text.replace(/:\s+(?=1[.)]\s+)/, ":\n\n");
    text = text.replace(/([^\n])\n(?=1[.)]\s+)/, "$1\n\n");
    for (let number = 2; number <= 20; number += 1) {
      text = text.replace(new RegExp(`[ \\t]+(?=${number}[.)][ \\t]+)`, "g"), "\n");
    }
  }
  const firstLine = text.indexOf("\n");
  return firstLine < 0 ? [text, ""] : [text.slice(0, firstLine), text.slice(firstLine).trim()];
}

export function renderWrittenQuestionCopy(source, notation, titleId) {
  const [question, body] = layoutWrittenPrompt(source);
  const prompt = renderLessonInline(question, notation);
  const heading = titleId ? `<h1 id="${escapeHtml(titleId)}">${prompt}</h1>` : `<p class="question-explanation-prompt">${prompt}</p>`;
  return heading + (body ? `<div class="markdown-rendered lesson-exam-body">${renderMarkdownDocument(body, notation)}</div>` : "");
}

/** Written answers are self-checked; worked solutions stay in the explanation dialog. */
export function renderExamQuestion(container, step, { locale = "ar", inlineAnswer = false, onBack, onContinue, onReveal, onFlip, onAssess, onAnswer, beforeAnswer, registerSessionSave, selfCheck = true } = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  const { content } = step;
  const titleId = `exam-title-${step.id}`;
  const solutionId = `exam-solution-${step.id}`;
  const ar = locale === "ar";
  const notation = { locale, westernNotation:usesWesternLessonNotation(container) };
  const questionHeader = renderQuestionHeader(content);
  const continueLabel = ar ? "متابعة" : "CONTINUE";
  const questionCopy = renderWrittenQuestionCopy(content.body, notation, titleId);
  const answerCopy = `<div class="markdown-rendered lesson-final-answer" data-exam-final-answer>${renderMarkdownDocument(content.finalAnswer || (ar ? "الإجابة النهائية غير متاحة حاليًا." : "The final answer is currently unavailable."), notation)}</div>
    ${selfCheck ? `<fieldset class="lesson-self-check" data-exam-self-check><legend>${ar ? "كيف كانت إجابتك؟" : "How did you do?"}</legend><div>
    <button class="system-action system-action--primary" type="button" data-exam-correct="true" aria-pressed="false">${ar ? "صحيحة" : "Correct"}<svg class="lesson-self-check-mark" viewBox="0 0 28 28" aria-hidden="true" focusable="false"><circle cx="14" cy="14" r="14" fill="#fff"/><path d="m8 14 4 4 8-8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <button class="system-action system-action--primary" type="button" data-exam-correct="false" aria-pressed="false">${ar ? "خاطئة" : "Wrong"}<svg class="lesson-self-check-mark" viewBox="0 0 28 28" aria-hidden="true" focusable="false"><circle cx="14" cy="14" r="14" fill="#fff"/><path d="m10 10 8 8m0-8-8 8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></button>
    </div><p class="lesson-self-check-error" data-exam-choice-error role="alert" hidden></p></fieldset>` : ""}`;
  container.dataset.lessonPresentation = inlineAnswer ? "reading-question" : "flashcard";
  replaceQuestionShell(container,renderTemplateShell({
    titleId, locale, showScrollIndicator:inlineAnswer, horizontal:inlineAnswer,
    contentHeader:inlineAnswer ? questionHeader : "",
    content:inlineAnswer ? `<article class="level-lesson-copy english-reading-written" data-exam-card>
      <section data-exam-front>${questionCopy}</section>
      <section id="${escapeHtml(solutionId)}" class="english-reading-answer" data-exam-solution tabindex="-1" aria-labelledby="${escapeHtml(solutionId)}-title" hidden>
        <h2 id="${escapeHtml(solutionId)}-title">Model answer</h2>${answerCopy}
      </section>
    </article>` : `<article class="level-lesson-copy lesson-exam-question" data-exam-card aria-label="${ar ? "بطاقة مراجعة" : "Review flashcard"}">
      <div class="lesson-flashcard-rotor">
        <section class="lesson-flashcard-face" data-exam-front aria-hidden="false">
          ${questionHeader}
          <div id="${escapeHtml(titleId)}-scroll" class="lesson-flashcard-scroll" tabindex="0" role="region" aria-label="${ar ? "السؤال" : "Question"}" aria-keyshortcuts="Enter Space" aria-description="${ar ? "اضغط Enter أو مسافة لقلب البطاقة" : "Press Enter or Space to flip the card"}">
            <div class="lesson-flashcard-copy">
              ${questionCopy}
            </div>
          </div>
          ${renderTemplateScrollIndicators({ scrollId:`${titleId}-scroll`, locale, horizontal:true })}
        </section>
        <section id="${escapeHtml(solutionId)}" class="lesson-flashcard-face lesson-flashcard-back" data-exam-solution hidden inert aria-hidden="true">
          ${questionHeader}
          <div id="${escapeHtml(solutionId)}-scroll" class="lesson-flashcard-scroll" tabindex="0" role="region" aria-label="${ar ? "الإجابة" : "Answer"}" aria-keyshortcuts="Enter Space" aria-description="${ar ? "اضغط Enter أو مسافة لقلب البطاقة" : "Press Enter or Space to flip the card"}">
            <div class="lesson-flashcard-copy">
              ${answerCopy}
            </div>
          </div>
          ${renderTemplateScrollIndicators({ scrollId:`${solutionId}-scroll`, locale, horizontal:true })}
        </section>
      </div>
    </article>`,
    footer:renderTemplateFooter({ locale, primaryLabel:inlineAnswer ? "أظهر الإجابة" : continueLabel,
      primaryAttributes:inlineAnswer ? { lang:"ar", dir:"rtl", "aria-controls":solutionId, "aria-expanded":"false" } : { disabled:!selfCheck } }),
  }));
  const card = container.querySelector("[data-exam-card]");
  if (ar && !inlineAnswer) {
    highlightEnglishText(card.querySelector("[data-exam-front] .lesson-flashcard-copy"));
    highlightEnglishText(card.querySelector("[data-exam-solution] .lesson-flashcard-copy"));
  }
  const rotor = card.querySelector(".lesson-flashcard-rotor");
  const front = card.querySelector("[data-exam-front]");
  const solution = card.querySelector("[data-exam-solution]");
  spaceWorkedEquations(solution);
  const next = container.querySelector("[data-template-primary]");
  const footer = next.closest(".level-layout-actions");
  footer.classList.add("lesson-exam-actions");
  footer.querySelector('.level-feedback').insertAdjacentHTML("afterend", renderQuestionRatingControls(locale, { hidden:true }));
  const rating = footer.querySelector(".level-question-rating-panel");
  rating.inert = true;
  mountQuestionRating(footer, signal);
  let flipped = false;
  let revealed = false;
  let assessment = null;
  let checking = false;
  let retryAnswer;
  let answered = false;
  let submitted = false;
  let animation = null;
  let pointerStart = null;
  let dragged = false;

  const refreshScrollIndicators = [];
  const isFlipping = () => rotor.classList.contains("is-flipping");
  if (inlineAnswer) {
    mountMarkdownFeatures(card, { locale, signal, scrollSurface:container.querySelector(".level-layout-task") });
    refreshScrollIndicators.push(mountTemplateScrollIndicator(container, { signal }));
  }
  card.querySelectorAll(".lesson-flashcard-scroll").forEach((scroll, index) => {
    mountSummaryScans(scroll, { titleId:`${titleId}-face-${index}`, locale, signal, exam:true });
    mountMarkdownFeatures(scroll, { locale, signal, scrollSurface:scroll });
    refreshScrollIndicators.push(mountTemplateScrollIndicator(scroll.parentElement, { signal, surface:scroll, isPaused:isFlipping }));
  });
  const hideInactiveFace = () => {
    front.hidden = flipped;
    solution.hidden = !flipped;
    rotor.classList.remove("is-flipping");
    refreshScrollIndicators.forEach(refresh => refresh?.());
  };
  const flip = showAnswer => {
    if (showAnswer === flipped || signal.aborted) return;
    const animate = !prefersReducedMotion() && typeof rotor.animate === "function";
    const from = getComputedStyle(rotor).transform;
    // Keep nested scrollbars and cues off both faces until the transform settles.
    rotor.classList.toggle("is-flipping", animate);
    animation?.cancel();
    animation = null;
    front.hidden = false;
    solution.hidden = false;
    flipped = showAnswer;
    onFlip?.({revealed:showAnswer});
    rotor.classList.toggle("is-flipped", flipped);
    front.inert = flipped;
    solution.inert = !flipped;
    front.setAttribute("aria-hidden", String(flipped));
    solution.setAttribute("aria-hidden", String(!flipped));
    if (flipped && !selfCheck) {
      next.disabled = false;
      rating.hidden = false;
      rating.inert = false;
    }
    if (flipped && !revealed) { revealed = true; onReveal?.(); }
    const visibleFace = flipped ? solution : front;
    const visibleScroll = visibleFace.querySelector(".lesson-flashcard-scroll");
    if (!animate) {
      hideInactiveFace();
      visibleScroll.focus({ preventScroll:true });
      // Let the retained 3D face paint before retrying a deferred focus change.
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        if (signal.aborted || flipped !== showAnswer || !visibleScroll.isConnected || visibleFace.hidden || visibleFace.inert) return;
        const active = document.activeElement;
        if (active === document.body || (active?.matches(".lesson-flashcard-scroll") && card.contains(active))) {
          visibleScroll.focus({ preventScroll:true });
        }
      }));
      return;
    }
    visibleScroll.focus({ preventScroll:true });
    const turn = rotor.animate([
      { transform:from }, { transform:flipped ? "rotateY(180deg)" : "rotateY(0deg)" },
    ], { duration:420, easing:"cubic-bezier(.2,.7,.2,1)" });
    animation = turn;
    void turn.finished.then(() => {
      if (signal.aborted || animation !== turn) return;
      animation = null;
      hideInactiveFace();
    }).catch(() => {});
  };
  container.querySelectorAll("[data-exam-correct]").forEach(button => {
    button.addEventListener("click", () => {
      if (!flipped || submitted || retryAnswer || checking || answered) return;
      container.querySelector("[data-answer-blocked-message]")?.remove();
      container.querySelector("[data-exam-choice-error]").hidden = true;
      assessment = button.dataset.examCorrect === "true";
      onAssess?.({ correct:assessment });
      rating.hidden = false;
      rating.inert = false;
      container.querySelectorAll("[data-exam-correct]").forEach(control => {
        control.setAttribute("aria-pressed", String(control === button));
      });
      next.disabled = false;
    }, { signal });
  });
  card.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!["Enter", " "].includes(event.key) || !event.target.matches(".lesson-flashcard-scroll")) return;
    event.preventDefault();
    flip(!flipped);
  }, { signal });
  card.addEventListener("pointerdown", event => {
    pointerStart = { x:event.clientX, y:event.clientY };
    dragged = false;
  }, { signal, passive:true });
  card.addEventListener("pointermove", event => {
    if (pointerStart && Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 8) dragged = true;
  }, { signal, passive:true });
  card.addEventListener("pointercancel", () => { dragged = true; pointerStart = null; }, { signal });
  card.addEventListener("click", event => {
    pointerStart = null;
    if (inlineAnswer || dragged || window.getSelection()?.toString() || event.target.closest("button,a,summary,input,textarea,select,pre,.lesson-summary-scan.is-expanded")) return;
    const scroll = event.target.closest(".lesson-flashcard-scroll");
    if (scroll) {
      const bounds = scroll.getBoundingClientRect();
      const left = bounds.left + scroll.clientLeft;
      if (event.clientX < left || event.clientX > left + scroll.clientWidth || event.clientY > bounds.top + scroll.clientTop + scroll.clientHeight) return;
    }
    flip(!flipped);
  }, { signal });
  const showBlocked = text => {
    let message = container.querySelector("[data-answer-blocked-message]");
    if (!message) {
      message = document.createElement("p");
      message.dataset.answerBlockedMessage = "";
      message.setAttribute("role", "status");
      container.querySelector("[data-exam-self-check]").append(message);
    }
    message.textContent = text;
  };
  let savingAssessment;
  const saveAssessment = () => {
    if (savingAssessment) return savingAssessment;
    if (!selfCheck || assessment === null || answered) return Promise.resolve(true);
    checking = true;
    next.disabled = true;
    savingAssessment = (async () => {
      try {
        let blocked = retryAnswer ? undefined : await beforeAnswer?.();
        if (signal.aborted) return false;
        if (!blocked) {
          const saved = retryAnswer ? await retryAnswer() : await onAnswer?.({ correct:assessment });
          if (signal.aborted) return false;
          if (saved?.status === "failed") {
            retryAnswer = saved.retry;
            blocked = "تعذّر تأكيد الإجابة. احتُفظ بها بأمان. اتصل بالإنترنت وحاول مجددًا.";
          }
        }
        if (blocked) {
          showBlocked(blocked);
          return false;
        }
        answered = true;
        return true;
      } catch {
        if (!signal.aborted) showBlocked("تعذّر تأكيد الإجابة. اتصل بالإنترنت وحاول مجددًا.");
        return false;
      } finally {
        checking = false;
        savingAssessment = null;
        if (!submitted) next.disabled = false;
      }
    })();
    return savingAssessment;
  };
  registerSessionSave?.(saveAssessment);
  next.addEventListener("click", async () => {
    if (next.disabled || submitted) return;
    if (inlineAnswer && !flipped) {
      flipped = true;
      solution.hidden = false;
      next.removeAttribute("aria-controls");
      next.removeAttribute("aria-expanded");
      next.removeAttribute("lang");
      next.removeAttribute("dir");
      next.querySelector("[data-template-action-label]").textContent = continueLabel;
      if (!selfCheck) {
        rating.hidden = false;
        rating.inert = false;
      }
      onFlip?.({ revealed:true });
      onReveal?.();
      solution.focus();
      refreshScrollIndicators.forEach(refresh => refresh?.());
      return;
    }
    if (selfCheck && assessment === null) {
      if (!flipped) flip(true);
      const message = container.querySelector("[data-exam-choice-error]");
      message.textContent = ar ? "اختر أولًا: أجبتُ بشكل صحيح أو أجبتُ بشكل خاطئ." : "Choose I got it right or I got it wrong first.";
      message.hidden = false;
      message.scrollIntoView({ block:"nearest" });
      container.querySelector("[data-exam-correct]").focus({ preventScroll:true });
      return;
    }
    if (!await saveAssessment() || signal.aborted) return;
    try {
      submitted = true;
      next.disabled = true;
      if (await onContinue?.() === false) submitted = false;
    } catch {
      if (!signal.aborted) showBlocked("تعذّر تأكيد الإجابة. اتصل بالإنترنت وحاول مجددًا.");
    } finally { if (!submitted) next.disabled = false; }
  }, { signal });
  container.querySelector("[data-template-back]").addEventListener("click", () => onBack?.(), { signal });
  return () => {
    controller.abort();
    animation?.cancel();
    rotor?.classList.remove("is-flipping");
    delete container.dataset.lessonPresentation;
  };
}
