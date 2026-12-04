import { escapeHtml, prefersReducedMotion } from "../../lib/dom.js";
import { EXPLANATION_GEM_COST } from "../../domain/question-explanations.js";
import { renderLessonInline, renderMarkdownDocument, mountMarkdownFeatures } from "../../markdown/renderer.js";
import { spaceWorkedEquations, usesWesternLessonNotation } from "./shared.js";
import { renderTemplateScrollIndicators, mountTemplateScrollIndicator } from "../template-shell.js";
import { getLessonUiCopy, lessonChoiceMarker } from "../lesson-ui-copy.js";
import { renderWrittenQuestionCopy } from "./exam-question.js";
import { renderQuestionChoice, renderQuestionExample } from "./question-layout.js";
import { highlightEnglishText } from "./english-text.js";
import { mountSummaryScans } from "./summary-scans.js";

function renderQuestionRecap(step, notation, english) {
  if (!step) return "";
  const { content, type } = step;
  const { locale } = notation;
  const question = type === "exam-question" ? renderWrittenQuestionCopy(content.body, notation)
    : `<p class="question-explanation-prompt">${renderLessonInline(content.prompt, notation)}</p>${renderQuestionExample(content.example, notation)}<ol class="question-explanation-choices" role="list" aria-label="${getLessonUiCopy(locale).answerChoices}">${content.answers.map((answer, index) =>
      `<li><span>${lessonChoiceMarker(index, locale)}</span><span>${renderQuestionChoice(answer, notation)}</span></li>`).join("")}</ol>`;
  if (english) return `<details class="question-explanation-recap question-explanation-recap--english"><summary>نص السؤال بالإنجليزية</summary><div class="question-explanation-original" lang="en" dir="ltr">${question}</div></details>`;
  return `<section class="question-explanation-recap" aria-labelledby="question-explanation-recap-title"><h3 id="question-explanation-recap-title">${locale === "ar" ? "السؤال" : "Question"}</h3>${question}</section>`;
}

/** A purchase opens reading only; it never answers or completes the question. */
export function mountQuestionExplanation({ host, step = null, explanation, locale = "ar", signal, onOpen }) {
  if (!explanation) return;
  const subject = host.closest("[data-subject]")?.getAttribute("data-subject");
  const english = host.hasAttribute("data-english-reading") || /(?:^|-)english(?:-reading-plus)?$/.test(subject || "");
  const explanationLocale = english ? "ar" : locale;
  const questionLocale = english ? "en" : locale;
  const ar = explanationLocale === "ar";
  const footer = host.querySelector(".level-layout-actions");
  const primary = footer?.querySelector("[data-template-primary]");
  if (!primary) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "level-action level-action--explain system-action--gold";
  button.dataset.questionExplain = "";
  button.setAttribute("aria-haspopup","dialog");
  if (ar) {
    button.lang = "ar";
    button.dir = "rtl";
  }
  const updateLabel = () => {
    const unlocked = explanation.isUnlocked();
    const included = explanation.isIncluded?.();
    const free = explanation.isFree?.();
    button.dataset.explanationIncluded = String(Boolean(included));
    button.innerHTML = `<span>${ar ? "اشرح" : "Explain"}</span>${included
      ? '<span class="explanation-included ui-number" aria-hidden="true">∞</span>'
      : unlocked ? "" : `<span class="explanation-price"><bdi class="ui-number">${EXPLANATION_GEM_COST}</bdi><img src="assets/icons/nav-gem.svg" width="22" height="22" alt="${ar ? "جوهرة" : "gems"}"></span>`}`;
    button.setAttribute("aria-label",free ? (ar ? "اشرح، مشمول مجانًا" : "Explain, included for free") : included ? (ar ? "اشرح، مشمول مع سوبر" : "Explain, included with Super")
      : unlocked ? (ar ? "عرض الشرح المفتوح" : "View unlocked explanation")
        : (ar ? `اشرح، فتح دائم مقابل ${EXPLANATION_GEM_COST} جوهرة` : `Explain, unlock for ${EXPLANATION_GEM_COST} gems`));
  };
  updateLabel();
  const unsubscribe = explanation.subscribe?.(updateLabel);
  signal.addEventListener("abort",() => unsubscribe?.(),{once:true});
  (footer.querySelector("[data-template-back]") || primary).before(button);
  footer.classList.add("level-layout-actions--explanations");
  let dialog;
  let opening;
  let closingAnimation;
  let unlocking = false;
  const removeDialog = () => {
    opening?.abort();
    closingAnimation?.cancel();
    closingAnimation = null;
    dialog?.remove();
    dialog = null;
  };
  button.addEventListener("click",async () => {
    if (dialog?.open || unlocking || signal.aborted) return;
    // A native close event is queued; retire its dialog before a quick reopen.
    if (dialog) removeDialog();
    const wasIncluded = button.dataset.explanationIncluded === "true";
    updateLabel();
    if (wasIncluded && !explanation.isIncluded?.() && !explanation.isUnlocked()) return;
    opening = new AbortController();
    const requestSignal = AbortSignal.any([signal,opening.signal]);
    let result, unlockError;
    unlocking = true;
    button.setAttribute("aria-busy","true");
    try {
      result = await explanation.unlock({signal:requestSignal});
    } catch (error) {
      if (error.code === "insufficient-gems") return;
      unlockError = error;
    } finally {
      unlocking = false;
      button.removeAttribute("aria-busy");
      updateLabel();
    }
    if (requestSignal.aborted || document.querySelector('.super-invitation[open][data-mode="gems"]')) return;
    dialog = document.createElement("dialog");
    const activeDialog = dialog;
    activeDialog.className = "question-explanation-dialog";
    if (subject) activeDialog.dataset.subject = subject;
    activeDialog.dir = ar ? "rtl" : "ltr";
    activeDialog.lang = explanationLocale;
    activeDialog.setAttribute("aria-labelledby","question-explanation-title");
    activeDialog.innerHTML = `<header><h2 id="question-explanation-title">${ar ? "الشرح المفصّل" : "Detailed explanation"}</h2><button class="app-close" type="button" data-explanation-close aria-label="${ar ? "إغلاق الشرح" : "Close explanation"}">×</button></header><div class="question-explanation-reading"><div id="question-explanation-scroll" data-explanation-body tabindex="0" role="region" aria-labelledby="question-explanation-title" aria-busy="true"><p role="status">${ar ? "جارٍ فتح الشرح…" : "Opening explanation…"}</p></div>${renderTemplateScrollIndicators({scrollId:"question-explanation-scroll",locale:explanationLocale,horizontal:true})}</div>`;
    let closing = false;
    const dismiss = () => {
      if (closing || !activeDialog.open) return;
      closing = true;
      opening.abort();
      if (prefersReducedMotion() || !activeDialog.animate) { activeDialog.close(); return; }
      const from = getComputedStyle(activeDialog).transform;
      activeDialog.getAnimations().forEach(animation => animation.cancel());
      closingAnimation = activeDialog.animate([{transform:from},{transform:"translateY(100%)"}],
        {duration:220,easing:"cubic-bezier(.4,0,1,1)",fill:"forwards"});
      void closingAnimation.finished.then(() => {
        if (!signal.aborted && dialog === activeDialog) activeDialog.close();
      }).catch(() => {});
    };
    activeDialog.querySelector("[data-explanation-close]").addEventListener("click",dismiss,{signal:requestSignal});
    activeDialog.addEventListener("cancel",event => { event.preventDefault(); dismiss(); },{signal:requestSignal});
    activeDialog.addEventListener("close",() => {
      if (dialog !== activeDialog) { activeDialog.remove(); return; }
      removeDialog();
      if (!signal.aborted && button.isConnected) button.focus({preventScroll:true});
    },{once:true});
    document.body.append(activeDialog);
    activeDialog.showModal();
    const body = activeDialog.querySelector("[data-explanation-body]");
    try {
      if (unlockError) throw unlockError;
      if (requestSignal.aborted || dialog !== activeDialog) return;
      updateLabel();
      const westernNotation = english || usesWesternLessonNotation(activeDialog);
      const questionNotation = { locale:questionLocale, westernNotation };
      const solutionNotation = { locale:explanationLocale, westernNotation, highlightQuotes:true };
      body.innerHTML = `${renderQuestionRecap(step, questionNotation, english)}${result.note ? `<p class="question-explanation-note">${escapeHtml(result.note)}</p>` : ""}<div class="markdown-rendered" data-explanation-solution>${renderMarkdownDocument(result.markdown, solutionNotation)}</div>`;
      const recap = body.querySelector(".question-explanation-recap");
      if (recap) {
        if (questionLocale === "ar") highlightEnglishText(recap);
        mountSummaryScans(recap,{titleId:"question-explanation-recap",locale:explanationLocale,signal:requestSignal,exam:true});
      }
      const solution = body.querySelector("[data-explanation-solution]");
      if (english) {
        solution.querySelectorAll('bdi[dir="ltr"],p[dir="auto"],li > span[dir="auto"]').forEach(element => {
          if (/[A-Za-z]/.test(element.textContent) && !/\p{Script=Arabic}/u.test(element.textContent)) element.lang = "en";
        });
      }
      spaceWorkedEquations(solution);
      mountMarkdownFeatures(body,{locale:explanationLocale,signal:requestSignal,scrollSurface:body});
      mountTemplateScrollIndicator(activeDialog.querySelector(".question-explanation-reading"),{surface:body,signal:requestSignal});
      onOpen?.();
    } catch (error) {
      if (requestSignal.aborted || dialog !== activeDialog) return;
      body.innerHTML = `<p role="status">${error.code === "connection-required"
          ? (ar ? "اتصل بالإنترنت لفتح شرح جديد بالجواهر. الشروح المفتوحة وشروح سوبر المحمّلة متاحة دون إنترنت." : "Connect to unlock a new explanation with gems. Downloaded unlocked and Super explanations are available offline.")
        : error.code === "unavailable"
          ? (ar ? "الشرح المفصّل لهذا السؤال غير متاح حاليًا. لم تُخصم أي جواهر." : "This explanation is not available yet. No gems were charged.")
          : (ar ? "تعذّر فتح الشرح. أغلق النافذة وحاول مجددًا؛ لن تُخصم الجواهر مرتين." : "Could not open the explanation. Close and retry; you will not be charged twice.")}</p>`;
      updateLabel();
    } finally {
      if (dialog === activeDialog) body.setAttribute("aria-busy","false");
    }
  },{signal});
  signal.addEventListener("abort",removeDialog,{once:true});
}
