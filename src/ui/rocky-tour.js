import { createFirstRunTourState } from '../services/first-run-tour.js';
import { createRockyTourSpotlight } from './rocky-tour-spotlight.js';
import { showDailyStreak } from './subject-completion.js';

const QUIET_PERIOD_MS = 12000;
const TIP_DELAY_MS = 650;
const TIP_READY_WINDOW_MS = 3000;
const authoredStep = id => [...document.querySelectorAll('.lesson-view [data-lesson-step]')]
  .find(node => node.dataset.lessonStep === id);

const tips = {
  flashcard:{message:'المس السؤال لتقلب البطاقة وترى الحل.',gesture:'tap'},
  rating:{message:'تُقيّم الإجابة تلقائيًا. يمكنك تغيير التقييم لمراجعتها لاحقًا.'},
  explain:{message:'يمكنك فتح الشرح إذا أردت مراجعة طريقة الحل.',gesture:'tap'},
  'report-send':{message:'يساعدنا وصف المشكلة على مراجعة السؤال.'},
  'rated-filter':{message:'اختر تقييمًا لعرض الأسئلة التي تريد مراجعتها.'},
};

function available(target) {
  if (!target?.isConnected || target.closest('[hidden],[inert],[aria-hidden="true"],.lesson-view:not(.is-visible)')) return false;
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
  return (!dialog || dialog.contains(target)) && getComputedStyle(target).visibility === 'visible'
    && Boolean(target.getClientRects().length);
}

export function createRockyTour({service,storage}) {
  const state = createFirstRunTourState({service,storage});
  const controller = new AbortController();
  const {signal} = controller;
  let owner = service.getLearnerProgressOwner(), spotlight, observer, frame = 0, streakDialog;
  let pending, shown, timer = 0;

  function dismiss() {
    clearTimeout(timer);
    timer = 0;
    pending = shown = null;
    spotlight?.hide();
  }
  function skip() {
    state.finish();
    dismiss();
  }
  function blocked() {
    return document.hidden || document.body.classList.contains('product-flow-active');
  }
  function eligible(saved,id) {
    const elapsed = Date.now() - saved?.lastTipAt;
    return saved?.status === 'active' && !saved.seen.includes(id) && !(elapsed >= 0 && elapsed < QUIET_PERIOD_MS);
  }
  function offer(id,target) {
    if (pending || shown || !target || !eligible(state.read(),id)) return;
    mount();
    pending = {id,target,expires:performance.now()+TIP_READY_WINDOW_MS};
    timer = setTimeout(renderPending,TIP_DELAY_MS);
  }

  function renderPending() {
    timer = 0;
    const tip = pending, saved = state.read();
    if (owner !== service.getLearnerProgressOwner() || !eligible(saved,tip.id) || blocked() || !tip.target.isConnected) return dismiss();
    if (document.querySelector('#app-splash') || !available(tip.target)) {
      if (performance.now() < tip.expires) timer = setTimeout(renderPending,100);
      else dismiss();
      return;
    }
    pending = null;
    if (!spotlight.show({...tips[tip.id],id:tip.id,target:tip.target})) return;
    shown = tip;
    state.patch({seen:[...saved.seen,tip.id],lastTipAt:Date.now()});
  }

  function releaseStreak() {
    const saved = state.read();
    if (!saved?.pendingStreak || streakDialog || document.querySelector('dialog[open]')) return;
    if (document.querySelector('.lesson-view.is-visible [data-live-authored-step]')) return;
    if (new URLSearchParams(location.search).has('lesson')) return;
    const streakOwner = owner;
    dismiss();
    state.patch({sessionDone:true,firstSessionPending:false});
    const dialog = showDailyStreak(document.body,saved.pendingStreak,signal,() => {
      if (streakDialog !== dialog || streakOwner !== service.getLearnerProgressOwner()) return;
      streakDialog = null;
      state.patch({pendingStreak:null});
    });
    streakDialog = dialog;
  }

  function update() {
    frame = 0;
    if (blocked() || !state.active() || pending && !pending.target.isConnected || shown && !available(shown.target)) dismiss();
    if (!blocked() && !document.querySelector('#app-splash')) releaseStreak();
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  function mount() {
    if (spotlight) return;
    spotlight = createRockyTourSpotlight({onNext:dismiss,onSkip:skip,onUnavailable:dismiss});
    observer = new MutationObserver(schedule);
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,
      attributeFilter:['class','hidden','open','inert','aria-hidden','disabled']});
  }

  function dismissOnInteraction(event) {
    if ((pending || shown) && !event.target.closest?.('.rocky-app-tour')) dismiss();
  }

  const unsubscribe = service.subscribe(() => {
    const nextOwner = service.getLearnerProgressOwner();
    if (nextOwner === owner) return;
    dismiss();
    owner = nextOwner;
    streakDialog?.close();
    streakDialog = null;
    resume();
  });

  function resume() {
    if (state.active() || state.read()?.pendingStreak) mount();
    if (spotlight) schedule();
  }

  document.addEventListener('pointerdown',dismissOnInteraction,{signal,capture:true,passive:true});
  document.addEventListener('click',dismissOnInteraction,{signal,capture:true});
  document.addEventListener('wheel',dismissOnInteraction,{signal,capture:true,passive:true});
  document.addEventListener('keydown',event => {
    if (event.key !== 'Escape' && event.key !== 'Tab') dismissOnInteraction(event);
  },{signal,capture:true});
  document.addEventListener('visibilitychange',schedule,{signal});
  window.addEventListener('popstate',dismiss,{signal});
  window.addEventListener('storage',resume,{signal});

  return Object.freeze({
    isDemo:() => false,
    resume,
    arm(){state.start();resume();},
    deferStreak(outcome) {
      const saved = state.read();
      if (!saved?.firstSessionPending || saved.sessionDone) return false;
      state.patch({pendingStreak:outcome});
      resume();
      return true;
    },
    lessonEvent(event) {
      if (!state.active()) return;
      const step = event.step && authoredStep(event.step.id);
      if (event.type === 'question') {
        dismiss();
        if (event.step.type === 'exam-question')
          offer('flashcard',step?.querySelector('[data-exam-front] .lesson-flashcard-scroll'));
      } else if (event.type === 'reveal' || event.type === 'flip') {
        dismiss();
        if (event.type === 'reveal' && !state.has('flashcard')) state.mark('flashcard');
      } else if (event.type === 'answer' && step) {
        if (!['rating','easy','hard'].some(state.has)) offer('rating',step.querySelector('.level-question-ratings'));
        else if (event.correct === false) offer('explain',step.querySelector('[data-question-explain]:not([disabled])'));
      } else if (event.type === 'report') {
        offer('report-send',document.querySelector('.question-report-dialog[open] [data-question-report-form] fieldset'));
      } else if (event.type === 'rated-subject') {
        offer('rated-filter',event.target);
      } else if (event.type === 'explanation' || event.type === 'complete') {
        dismiss();
      }
    },
    destroy() {
      dismiss();
      cancelAnimationFrame(frame);
      observer?.disconnect();
      spotlight?.destroy();
      controller.abort();
      unsubscribe();
    },
  });
}
