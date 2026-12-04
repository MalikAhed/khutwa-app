import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { ENGLISH_LESSONS } from "../../src/data/lessons/english/english-course.js";
import { getCurrentSubjectRoadmap, getSubjectRoadmap } from "../../src/data/subject-roadmaps.js";
import { loadSubjectLesson } from "../../src/data/lessons/subject-lesson-registry.js";
import { homeLearningSummary } from "../../src/domain/subject-progress.js";
import { parseLessonMarkdown } from "../../src/markdown/lesson-authoring.js";
import { findChrome, getAvailablePort, waitForServer, terminateProcess } from "./browser-session.mjs";

const port = await getAvailablePort();
const base = `http://127.0.0.1:${port}/`;
const output = process.env.BROWSER_SCREENSHOT_DIR || "/tmp/english-course-check";
await mkdir(output, { recursive:true });
const server = spawn(process.execPath, ["dev-server.mjs"], { env:{ ...process.env, PORT:String(port), LEARN_BACKEND:"local", LIVE_RELOAD:"0", ACCOUNTS_DATABASE_PATH:":memory:" }, stdio:"ignore" });
let browser;
try {
  await waitForServer(port);
  browser = await chromium.launch({ executablePath:await findChrome(), args:["--no-sandbox"] });
  const page = await browser.newPage({ viewport:{ width:1440, height:900 }, reducedMotion:"reduce" });
  const registration = await page.request.post(`${base}api/auth/register`, { data:{
    username:"gaza-elmi-english", phone:"0598201732", password:"English-course-123", curriculum:"gaza", path:"scientific",
  } });
  assert.equal(registration.status(), 201);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, page.url());
  const openQuestion = async (catalog, id, { practice = false } = {}) => {
    const part = catalog.parts.find(part => part.questionIds.includes(id));
    await page.goto(base + "?" + new URLSearchParams({ subject:"english", lesson:catalog.id, part:part.id, ...(practice ? {} : { question:id }) }));
    if (practice) {
      await page.locator("#app-splash").waitFor({ state:"detached" });
      await page.locator(`[data-question-jump="${id}"]`).click();
    }
    const host = page.locator(`[data-live-authored-step][data-lesson-step="${id}"]`);
    await host.waitFor();
    await page.locator("#app-splash").waitFor({ state:"detached" });
    assert.equal(await host.getAttribute("dir"), "ltr");
    assert.equal(await host.getAttribute("lang"), "en");
    await noOverflow();
  };
  const reading = ENGLISH_LESSONS.find(lesson => lesson.id === "english-u01-reading");
  const currentLessonIds = getCurrentSubjectRoadmap("english").units.flatMap(unit => unit.lessons.map(lesson => lesson.id));
  const { currentQuestionsTotal } = homeLearningSummary(new Map(), [getSubjectRoadmap("english")]);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height:width === 390 ? 740 : 900 });
    await page.goto(base + "?page=learn");
    const card = page.locator('.subject-card[data-subject="english"]');
    await card.waitFor();
    assert.equal(await card.isEnabled(), true);
    assert.equal((await card.locator("[data-subject-count]").textContent()).trim(), `${width === 1440 ? 0 : 1} / ${currentQuestionsTotal}`);
    await card.click();
    await page.locator('.subject-roadmap[data-subject="english"]').waitFor();
    assert.equal(await page.locator(".roadmap-unit").count(), 5);
    assert.deepEqual(await page.locator("[data-roadmap-lesson]").evaluateAll(nodes => [...new Set(nodes.map(node => node.dataset.roadmapLesson))]), currentLessonIds);
    await noOverflow();
    await page.screenshot({ path:`${output}/roadmap-${width}.png`, fullPage:true });

    await openQuestion(reading, "eng-2023-p007-qtext1-3-1", { practice:true });
    const passage = page.locator(".english-reading-text");
    const passageTab = page.getByRole("tab", { name:"النص", exact:true });
    const questionTab = page.getByRole("tab", { name:"السؤال", exact:true });
    const primary = page.locator("[data-template-primary]");
    const correctChoice = page.locator('[data-ui-lab-answer][data-correct="true"]');
    assert.equal(await page.locator(".english-reading-position").textContent(), "Question 4 of 10");
    assert.equal(await page.locator("[data-question-explain] > span").first().textContent(), "اشرح");
    await correctChoice.click();
    let passageScroll = 0;
    if (width === 390) {
      assert.ok((await correctChoice.boundingBox()).y < (await primary.boundingBox()).y);
      await passageTab.click();
      assert.equal(await passageTab.getAttribute("aria-selected"), "true");
      await page.screenshot({ path:`${output}/passage-${width}.png`, fullPage:true });
      passageScroll = await passage.evaluate(node => { node.scrollTop = 160; return node.scrollTop; });
      assert.ok(passageScroll > 0);
    } else {
      assert.equal(await passageTab.count(), 0);
      assert.ok((await passage.boundingBox()).x < (await correctChoice.boundingBox()).x);
    }
    assert.match(await passage.textContent(), /Hi everyone[\s\S]*Mahmoud/);
    assert.doesNotMatch(await passage.textContent(), /PDF p\.|printed p\./);
    if (width === 390) {
      await passageTab.press("Home");
      await passage.waitFor({ state:"hidden" });
      assert.equal(await questionTab.getAttribute("aria-selected"), "true");
      assert.equal(await questionTab.evaluate(button => button === document.activeElement), true);
      assert.equal(await correctChoice.getAttribute("aria-pressed"), "true");
    }
    await page.screenshot({ path:`${output}/mcq-${width}.png`, fullPage:true });
    await primary.click();
    await primary.filter({ hasText:"CONTINUE" }).waitFor();
    if (width === 1440) {
      const streak = page.locator(".lesson-daily-streak[open]");
      await streak.locator("button").click();
      await streak.waitFor({ state:"hidden" });
    }
    await primary.click();
    await page.locator('[data-lesson-step="eng-2023-p007-qtext1-3-2"]').waitFor();
    assert.equal(await page.locator(".english-reading-position").textContent(), "Question 5 of 10");
    if (width === 390) {
      await passageTab.click();
      assert.equal(await passage.evaluate(node => node.scrollTop), passageScroll);
      await questionTab.click();
    }
    await noOverflow();

    await openQuestion(reading, "eng-2023-p007-qtext1-2-1");
    assert.equal((await page.locator("[data-exam-front]").textContent()).trim(), "Where is Mahmoud now?");
    assert.equal(await page.locator("[data-exam-solution]").isVisible(), false);
    const evidence = passage.locator("mark[data-reading-evidence]");
    assert.equal(await evidence.count(), 0);
    await page.screenshot({ path:`${output}/written-question-${width}.png`, fullPage:true });
    await page.getByRole("button", { name:"أظهر الإجابة", exact:true }).press("Enter");
    await page.locator("[data-exam-solution]").waitFor({ state:"visible" });
    assert.equal(await page.locator("[data-exam-front]").isVisible(), true);
    assert.match(await page.locator("[data-exam-solution]").textContent(), /Mahmoud is in an English-speaking country/);
    assert.ok((await evidence.count()) > 0);
    assert.equal(await page.locator(".question-explanation-dialog[open]").count(), 0);
    if (width === 390) {
      assert.equal(await questionTab.getAttribute("aria-selected"), "true");
      const evidenceTab = page.locator('[data-reading-tab="passage"][data-reading-evidence-ready]');
      await evidenceTab.click();
      await passage.waitFor();
      assert.equal(await evidence.first().isVisible(), true);
      await questionTab.click();
      assert.equal(await page.locator("[data-exam-solution]").isVisible(), true);
    } else {
      assert.equal(await passage.isVisible(), true);
    }
    await primary.click();
    assert.equal(await page.locator("[data-exam-choice-error]").isVisible(), true);
    await page.locator("[data-exam-correct=true]").click();
    assert.equal(await page.locator("[data-template-primary]").isEnabled(), true);
    await noOverflow();
    await page.screenshot({ path:`${output}/written-answer-${width}.png`, fullPage:true });
    await page.getByRole("button", { name:/^اشرح/ }).click();
    const explanation = page.locator(".question-explanation-dialog[open]");
    await explanation.locator('[data-explanation-body][aria-busy="false"]').waitFor();
    assert.equal(await explanation.getAttribute("lang"), "ar");
    assert.equal(await explanation.getAttribute("dir"), "rtl");
    const teaching = explanation.locator("[data-explanation-solution]");
    assert.deepEqual(await teaching.getByRole("heading").allTextContents(), ["المطلوب منك", "كيف نحلّ؟", "الإجابة"]);
    assert.match(await teaching.textContent(), /محمود/);
    const original = explanation.locator(".question-explanation-original[lang=en][dir=ltr]");
    assert.equal(await original.isVisible(), false);
    await explanation.getByText("نص السؤال بالإنجليزية", { exact:true }).click();
    await original.waitFor();
    assert.match(await original.textContent(), /Where is Mahmoud now/);
    await page.screenshot({ path:`${output}/explain-${width}.png`, fullPage:true });
    await explanation.locator("[data-explanation-close]").click();
    await explanation.waitFor({ state:"hidden" });
  }
  await page.setViewportSize({ width:1440, height:900 });
  for (const catalog of ENGLISH_LESSONS.filter(lesson => currentLessonIds.includes(lesson.id))) {
    await openQuestion(catalog, catalog.parts[0].startStepId);
    assert.ok(await page.locator("[data-ui-lab-answer], [data-exam-card]").count() > 0, catalog.id);
  }
  const stories = ENGLISH_LESSONS.find(lesson => lesson.id === "english-u03-reading");
  await openQuestion(stories, "eng-2023-p033-qr1-a-1");
  const source = await loadSubjectLesson("english", stories.id);
  const content = parseLessonMarkdown(source.authoringSource).steps[0].content.body;
  for (const word of ["bananas", "Jan", "complete stranger"]) assert.ok(content.includes(word));
  assert.match(await page.locator(".english-reading-text").textContent(), /bananas[\s\S]*Jan/);
  assert.doesNotMatch(await page.locator("[data-live-authored-step]").textContent(), /PDF p\.|printed p\./);
  assert.deepEqual(errors, []);
  console.log("English browser check passed: Gaza Elmi passages, MCQ and written-answer interactions on desktop/mobile.");
} finally {
  await browser?.close();
  await terminateProcess(server);
}
