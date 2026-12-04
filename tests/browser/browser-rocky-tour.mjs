import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';
import {createAppServer} from '../../src/server/app-server.mjs';
import {readRuntimeConfig} from '../../src/server/runtime-config.mjs';
import {findChrome} from './browser-session.mjs';
const root=process.cwd(),output=process.env.BROWSER_SCREENSHOT_DIR||'/tmp/khutwa-rocky-tour-v2';
await mkdir(output,{recursive:true});
const app=await createAppServer({root,config:readRuntimeConfig({PORT:'0',LIVE_RELOAD:'0',ACCOUNTS_DATABASE_PATH:':memory:'},{root}),logger:()=>{}});
const base=`http://127.0.0.1:${await app.listen()}`;
const browser=await chromium.launch({executablePath:await findChrome(),headless:true,args:['--no-sandbox']});
async function learner(name,width=390,reduced=true,arm=true){
 const {account}=await app.accountStore.createAccount({username:name,curriculum:'gaza',path:'scientific',password:'Test-only-123'});
 const context=await browser.newContext({viewport:{width,height:width===1440?900:844},reducedMotion:reduced?'reduce':'no-preference'});
 await context.request.post(`${base}/api/auth/sign-in`,{data:{identifier:name,password:'Test-only-123'}});
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(base);await page.waitForFunction(()=>!document.querySelector('#app-splash'));
 if(width===390)assert.ok(await page.locator('.nav-links').evaluate(nav=>{const home=nav.querySelector('[data-page="learn"]'),x=home.getBoundingClientRect().left;return [...nav.children].filter(node=>node.getBoundingClientRect().width>0).every(node=>node.getBoundingClientRect().left<=x);}), 'Home is the rightmost mobile navigation item');
 if(arm)await page.evaluate(owner=>localStorage.setItem(`tawjihi:rocky-first-run:v1:${owner}`,JSON.stringify({version:3,status:'active',stage:'wait-question',seen:[]})),`account:${account.id}`);
 return {page,context,errors,owner:`account:${account.id}`};
}
const flashRoute = '/?subject=mathematics&lesson=average-change&part=average-change-practice';
const mcqRoute = '/?subject=ict&lesson=smartphone-operating-systems&part=android-features';
const guide = page => page.locator('.rocky-app-tour:not([hidden])');
const stage = (page,id) => page.locator(`.rocky-app-tour:not([hidden])[data-tour-step="${id}"]`).waitFor();
const savedTour = (page,owner) => page.evaluate(owner => JSON.parse(
  localStorage.getItem(`tawjihi:rocky-first-run:v1:${owner}`)
),owner);
const quiet = async page => {
  await page.waitForTimeout(1050);
  assert.equal(await guide(page).count(),0,'one interaction must not start a chain of tips');
};
const answer = async (page,correct) => {
  await page.locator(`[data-ui-lab-answer][data-correct=${correct}]`).first().click();
  await page.locator('[data-ui-lab-check]').click();
};

try {
  for (const width of [390,1440].filter(width=>!process.env.BROWSER_WIDTH||String(width)===process.env.BROWSER_WIDTH)) {
    const {page,context,errors} = await learner(`flash-${width}`,width,width===390);
    await page.goto(base+flashRoute);
    await stage(page,'flashcard');
    const flashTarget = page.locator('[data-exam-front] .lesson-flashcard-scroll');
    const hand = page.locator('.rocky-tour-gesture.is-visible');
    await hand.waitFor();
    assert.match(await hand.getAttribute('src'),width===390?/guidance-click-still\.svg$/:/guidance-click\.svg$/);
    assert.equal(await flashTarget.evaluate(target => {
      const cue = document.querySelector('.rocky-tour-gesture');
      const x = parseFloat(cue.style.left)+cue.offsetWidth*223/512;
      const y = parseFloat(cue.style.top)+cue.offsetHeight*129/512;
      const hit = document.elementFromPoint(x,y);
      return target.contains(hit) && !hit.closest('button,a,input,pre');
    }),true,'the fingertip points at a part of the real flashcard that flips it');
    assert.equal(await page.evaluate(() => document.querySelector('.rocky-app-tour').contains(document.activeElement)),false);
    const bounds = await guide(page).locator('.rocky-app-tour-guide').boundingBox();
    const viewport = page.viewportSize();
    assert.ok(bounds.x>=0 && bounds.y>=0 && bounds.x+bounds.width<=viewport.width && bounds.y+bounds.height<=viewport.height);
    await page.screenshot({path:`${output}/${width}-flashcard.png`});
    await flashTarget.focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-exam-self-check]').waitFor();
    await quiet(page);
    assert.equal(await page.locator('[data-exam-correct=true]').isEnabled(),true);
    assert.equal(await page.locator('.lesson-back.app-close').isEnabled(),true);
    assert.deepEqual(errors,[]);
    await context.close();
  }

  if (!process.env.BROWSER_WIDTH || process.env.BROWSER_WIDTH==='mcq') {
    const {page,context,owner,errors} = await learner('tour-answers');
    await page.goto(base+mcqRoute);
    await page.locator('[data-ui-lab-check]').waitFor();
    await quiet(page);
    await answer(page,true);
    await stage(page,'rating');
    assert.equal(await page.locator('.rocky-tour-gesture').isVisible(),false,'informational tips never draw a hand');
    assert.equal(await page.locator('.lesson-daily-streak[open]').count(),0,'a reward does not interrupt the first answer');
    await guide(page).locator('[data-rocky-tour-next]').click();
    await quiet(page);
    await page.locator('[data-question-report]').click();
    await page.locator('.question-report-dialog[open]').waitFor();
    await quiet(page);
    assert.equal(await page.locator('[data-question-hide]').isEnabled(),true,'the real report controls stay available during onboarding');
    await page.locator('[data-report-close]').click();
    await page.locator('.lesson-back.app-close').click();
    await page.locator('[data-authored-restart]').click();
    await page.locator('.lesson-daily-streak[open]').waitFor();
    await page.locator('.lesson-daily-streak button').click({timeout:60000});
    await quiet(page);
    assert.ok((await savedTour(page,owner)).sessionDone);
    assert.deepEqual(errors,[]);
    await context.close();

    const report = await learner('tour-report');
    await report.page.goto(base+mcqRoute);
    await report.page.locator('[data-question-report]').evaluate(flag => {
      flag.click();
      document.querySelector('.question-report-dialog[open] [data-report-close]').click();
    });
    await quiet(report.page);
    await report.page.locator('[data-question-report]').click();
    await stage(report.page,'report-send');
    assert.equal(await report.page.locator('.rocky-tour-gesture').isVisible(),false);
    assert.equal(await report.page.locator('[data-question-hide]').isEnabled(),true);
    await report.page.locator('[data-question-report-form] button[type=submit]').click();
    await report.page.locator('.question-report-dialog [data-report-close]').click();
    await quiet(report.page);
    assert.deepEqual(report.errors,[]);
    await report.context.close();

    const explain = await learner('tour-explain');
    await explain.page.evaluate(owner => {
      const key = `tawjihi:rocky-first-run:v1:${owner}`;
      localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)),seen:['rating']}));
    },explain.owner);
    await explain.page.goto(base+mcqRoute);
    await answer(explain.page,false);
    await stage(explain.page,'explain');
    assert.equal(await explain.page.locator('[data-question-explain]').evaluate(target => {
      const cue = document.querySelector('.rocky-tour-gesture');
      const x = parseFloat(cue.style.left)+cue.offsetWidth*223/512;
      const y = parseFloat(cue.style.top)+cue.offsetHeight*129/512;
      return target.contains(document.elementFromPoint(x,y));
    }),true,'the explanation hand points at its real button');
    await explain.page.locator('[data-question-explain]').click();
    await explain.page.locator('.question-explanation-dialog[open]').waitFor();
    await quiet(explain.page);
    await explain.page.locator('[data-explanation-close]').click();
    await quiet(explain.page);
    assert.deepEqual(explain.errors,[]);
    await explain.context.close();
  }

  if (!process.env.BROWSER_WIDTH || process.env.BROWSER_WIDTH==='persistence') {
    const {page,context,owner,errors} = await learner('tour-interrupt');
    await page.goto(base+flashRoute);
    await page.locator('[data-exam-front] .lesson-flashcard-scroll').click();
    await page.locator('[data-exam-self-check]').waitFor();
    await quiet(page);
    assert.ok((await savedTour(page,owner)).seen.includes('flashcard'),'using the card before the tip arrives records the discovery');
    await page.goto(base);
    await quiet(page);

    assert.deepEqual(errors,[]);
    await context.close();

    const optedOut = await learner('tour-skip');
    await optedOut.page.goto(base+mcqRoute);
    await answer(optedOut.page,true);
    await stage(optedOut.page,'rating');
    const second = await optedOut.context.newPage();
    await second.goto(base+flashRoute);
    await second.locator('[data-exam-card]').waitFor();
    await quiet(second);
    await guide(optedOut.page).locator('[data-rocky-tour-skip]').click();
    await second.waitForFunction(owner=>JSON.parse(localStorage.getItem(`tawjihi:rocky-first-run:v1:${owner}`)).status==='complete',optedOut.owner);
    await second.reload();
    await second.locator('[data-exam-card]').waitFor();
    await quiet(second);
    assert.deepEqual(optedOut.errors,[]);
    await optedOut.context.close();

    const returning = await learner('tour-returning',390,true,false);
    await returning.page.goto(base+flashRoute);
    await returning.page.locator('[data-exam-card]').waitFor();
    await quiet(returning.page);
    assert.equal(await savedTour(returning.page,returning.owner),null,'sign-in never enrolls an existing student');
    assert.deepEqual(returning.errors,[]);
    await returning.context.close();
  }

  console.log('Rocky contextual tips, exact tap targets, enabled controls, quiet exit and persisted opt-out passed.');
} finally {
  await browser.close();
  await app.close();
}
