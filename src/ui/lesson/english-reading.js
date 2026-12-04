import { escapeHtml } from "../../lib/dom.js";
import { renderMarkdownDocument } from "../../markdown/renderer.js";

const pageLabel = /^(?:PDF p\. \d+ · printed p\. \d+)[ \t]*$/gm;
const passageHeader = /^### (.+)\n\nPDF p\. \d+ · printed p\. \d+[ \t]*\n+/m;
const genericInstruction = /^Answer the (?:following )?questions[.:]?$/i;
const circleInstruction = /^Circle the symbol of the correct answer:\s*/i;

/** Split the reading material from the task using the English bank's source format. */
export function prepareEnglishQuestion(step, sourceStep = step) {
  const written = sourceStep.type === "exam-question";
  const field = written ? "body" : "example";
  const source = sourceStep.content?.[field];
  const cleanSource = source?.replace(pageLabel, "").trim();
  if (!source || cleanSource === source) return { step };

  const header = passageHeader.exec(source);
  const demoChoice = written && step.type === "mcq";
  const fallback = { step:{ ...step, content:{ ...step.content, [demoChoice ? "prompt" : field]:cleanSource } } };
  if (!header) return fallback;

  const prefix = source.slice(0, header.index).trim();
  const excerpt = source.slice(header.index + header[0].length).trim();
  let passage = excerpt;
  let task = prefix;
  if (written) {
    const prompt = sourceStep.content.prompt?.trim();
    if (!prompt) return fallback;
    const words = [...excerpt.matchAll(/\S+/g)];
    const promptWords = prompt.split(/\s+/);
    const end = words.slice(-promptWords.length);
    if (!end.length || end.map(word => word[0]).join(" ") !== promptWords.join(" ")) return fallback;
    passage = excerpt.slice(0, end[0].index).trimEnd();
    const question = excerpt.slice(end[0].index);
    const instruction = genericInstruction.test(prefix) ? "" : prefix;
    const [heading, ...details] = question.split("\n");
    task = [heading, instruction, details.join("\n").trim()].filter(Boolean).join("\n\n");
  }
  if (!passage) return fallback;

  const title = header[1];
  const content = { ...step.content };
  if (step.type === "mcq") {
    const [prompt, ...instructions] = demoChoice ? task.split("\n\n") : [content.prompt, task];
    content.prompt = prompt.replace(circleInstruction, "");
    content.example = instructions.filter(Boolean).join("\n\n");
  } else if (written) {
    content.body = task;
  }
  return {
    step:{ ...step, content },
    reading:{ title, passage, key:`${title}\n${passage}` },
  };
}

function highlightEvidence(passage, evidence) {
  const doc = passage.ownerDocument;
  const walker = doc.createTreeWalker(passage, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let source = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const start = source.length;
    source += node.textContent;
    nodes.push({ node, start, end:source.length });
  }

  const matches = [];
  for (const line of evidence.split(/\r?\n/)) {
    const quote = line.trim();
    if (!quote) continue;
    const words = quote.split(/\s+/).map(word => word.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"));
    const startBoundary = /^\w/.test(quote) ? "\\b" : "";
    const endBoundary = /\w$/.test(quote) ? "\\b" : "";
    const pattern = new RegExp(startBoundary + words.join("\\s+") + endBoundary, "g");
    const match = pattern.exec(source);
    if (!match) continue;
    // An ambiguous quote does not identify which occurrence supports the answer.
    pattern.lastIndex = match.index + 1;
    if (!pattern.test(source)) matches.push({ start:match.index, end:match.index + match[0].length });
  }

  const ranges = [];
  for (const match of matches.sort((a, b) => a.start - b.start)) {
    const previous = ranges.at(-1);
    if (previous && match.start < previous.end) previous.end = Math.max(previous.end, match.end);
    else ranges.push(match);
  }
  ranges.reverse();

  for (const part of nodes) {
    // Work back through each text node so earlier offsets survive the splits.
    for (const match of ranges) {
      const start = Math.max(match.start, part.start);
      const end = Math.min(match.end, part.end);
      if (end <= start) continue;
      const range = doc.createRange();
      range.setStart(part.node, start - part.start);
      range.setEnd(part.node, end - part.start);
      const mark = doc.createElement("mark");
      mark.dataset.readingEvidence = "";
      range.surroundContents(mark);
    }
  }
  return passage.querySelector("[data-reading-evidence]");
}

export function mountEnglishReading(host, reading, { position, total, scrollPositions, signal }) {
  const layout = host.querySelector(".level-layout-content");
  const header = layout.querySelector(".lesson-question-meta");
  const question = layout.querySelector(".level-layout-task");
  const questionTitle = question.getAttribute("aria-labelledby");
  const footer = host.querySelector(".level-layout-actions");
  const narrow = window.matchMedia("(max-width: 979px)");
  const panel = document.createElement("section");
  panel.id = "english-reading-passage";
  panel.className = "english-reading-panel";
  panel.setAttribute("aria-labelledby", "english-reading-title");
  panel.innerHTML = `<header class="english-reading-header">
    <h2 id="english-reading-title">${escapeHtml(reading.title)}</h2>
    </header><div class="english-reading-text markdown-rendered" tabindex="0" role="region" aria-labelledby="english-reading-title">
    ${renderMarkdownDocument(reading.passage, { locale:"en" })}</div>`;
  panel.hidden = narrow.matches;
  host.dataset.englishReading = "";
  layout.prepend(panel);
  header.insertAdjacentHTML("afterbegin", `<div class="english-reading-switch" role="tablist" aria-label="عرض السؤال أو النص" lang="ar" dir="rtl">
      <button id="english-reading-question-tab" type="button" role="tab" data-reading-tab="question" aria-selected="true" aria-controls="${escapeHtml(question.id)}">السؤال</button>
      <button id="english-reading-passage-tab" type="button" role="tab" data-reading-tab="passage" aria-selected="false" aria-controls="${panel.id}" tabindex="-1">النص</button>
    </div>
    <span class="english-reading-position">Question ${position} of ${total}</span>`);

  const tabs = header.querySelector(".english-reading-switch");
  const [questionTab, passageTab] = tabs.querySelectorAll("[role=tab]");
  const scroll = panel.querySelector(".english-reading-text");
  let selectedTab = questionTab;
  let questionScrollTop = 0;
  let pendingEvidence;
  const remember = () => {
    if (scroll.clientHeight) scrollPositions.set(reading.key, scroll.scrollTop);
  };
  const moveToEvidence = () => {
    if (!pendingEvidence || !scroll.clientHeight) return;
    scroll.scrollTop += pendingEvidence.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 24;
    pendingEvidence = null;
    delete passageTab.dataset.readingEvidenceReady;
    remember();
  };
  const applyView = () => {
    const mobile = narrow.matches;
    const passageSelected = mobile && selectedTab === passageTab;
    const questionWasHidden = question.hidden;
    if (passageSelected && !questionWasHidden) questionScrollTop = question.scrollTop;
    if (mobile && !passageSelected && !panel.hidden) remember();
    question.hidden = passageSelected;
    footer.hidden = passageSelected;
    panel.hidden = mobile && !passageSelected;
    host.toggleAttribute("data-english-reading-passage-view", passageSelected);

    questionTab.setAttribute("aria-selected", String(selectedTab === questionTab));
    passageTab.setAttribute("aria-selected", String(selectedTab === passageTab));
    questionTab.tabIndex = selectedTab === questionTab ? 0 : -1;
    passageTab.tabIndex = selectedTab === passageTab ? 0 : -1;
    if (mobile) {
      question.setAttribute("role", "tabpanel");
      question.setAttribute("aria-labelledby", questionTab.id);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", passageTab.id);
    } else {
      question.removeAttribute("role");
      question.setAttribute("aria-labelledby", questionTitle);
      panel.removeAttribute("role");
      panel.setAttribute("aria-labelledby", "english-reading-title");
    }

    if (!question.hidden && questionWasHidden) question.scrollTo({ top:questionScrollTop, behavior:"instant" });
    if (!panel.hidden) {
      scroll.scrollTop = scrollPositions.get(reading.key) || 0;
      moveToEvidence();
    }
  };
  const selectTab = tab => {
    if (tab !== selectedTab) {
      selectedTab = tab;
      applyView();
    }
    tab.focus({ preventScroll:true });
  };
  scroll.addEventListener("scroll", remember, { signal, passive:true });
  questionTab.addEventListener("click", () => selectTab(questionTab), { signal });
  passageTab.addEventListener("click", () => selectTab(passageTab), { signal });
  tabs.addEventListener("keydown", event => {
    let tab;
    if (event.key === "Home") tab = questionTab;
    if (event.key === "End") tab = passageTab;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") tab = selectedTab === questionTab ? passageTab : questionTab;
    if (!tab) return;
    event.preventDefault();
    selectTab(tab);
  }, { signal });
  narrow.addEventListener("change", applyView, { signal });
  signal.addEventListener("abort", () => {
    remember();
    question.hidden = false;
    question.removeAttribute("role");
    question.setAttribute("aria-labelledby", questionTitle);
    footer.hidden = false;
    tabs.remove();
    panel.remove();
    delete host.dataset.englishReading;
    delete host.dataset.englishReadingPassageView;
  }, { once:true });
  applyView();
  return evidence => {
    if (!evidence || signal.aborted) return;
    pendingEvidence = highlightEvidence(scroll, evidence);
    if (!pendingEvidence) return;
    passageTab.dataset.readingEvidenceReady = "";
    passageTab.setAttribute("aria-description", "الدليل مميّز في النص");
    moveToEvidence();
  };
}
