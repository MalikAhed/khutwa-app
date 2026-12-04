import { prefersReducedMotion } from "../lib/dom.js";
import { mountRockyCoach } from "./rocky-coach.js";

const clamp = (value,min,max) => Math.max(min,Math.min(value,max));

function visibleBox(element) {
  if (!element.isConnected || element.closest('[hidden],[inert],[aria-hidden="true"]')) return null;
  const rect = element.getBoundingClientRect();
  const viewport = window.visualViewport;
  const leftEdge = viewport?.offsetLeft ?? 0;
  const topEdge = viewport?.offsetTop ?? 0;
  let left = Math.max(leftEdge,rect.left), top = Math.max(topEdge,rect.top);
  let right = Math.min(leftEdge+(viewport?.width ?? innerWidth),rect.right);
  let bottom = Math.min(topEdge+(viewport?.height ?? innerHeight),rect.bottom);
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    const bounds = parent.getBoundingClientRect();
    if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) { left = Math.max(left,bounds.left); right = Math.min(right,bounds.right); }
    if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) { top = Math.max(top,bounds.top); bottom = Math.min(bottom,bounds.bottom); }
  }
  if (right-left < Math.min(rect.width,20) || bottom-top < Math.min(rect.height,20) || right<=left || bottom<=top) return null;
  return {left,top,right,bottom,width:right-left,height:bottom-top};
}

// One closed outline joins the rounded body and tail, so their borders cannot
// overlap or leave a seam when the Arabic text changes the bubble height.
function speechBubblePath(width,height,radius,above) {
  const l=1,t=1,r=width-1,b=height-1;
  const corner=Math.max(4,Math.min(radius,(height-24)/2,(width-24)/2));
  const cx=width/2,cy=height/2;
  const top=above
    ? `H${cx-10} C${cx-5} ${t} ${cx-4} -4 ${cx-2} -9 Q${cx} -13 ${cx+2} -9 C${cx+4} -4 ${cx+5} ${t} ${cx+10} ${t}`
    : '';
  const right=above ? ''
    : `V${cy-10} C${r} ${cy-5} ${r+5} ${cy-4} ${r+10} ${cy-2} Q${r+14} ${cy} ${r+10} ${cy+2} C${r+5} ${cy+4} ${r} ${cy+5} ${r} ${cy+10}`;
  return `M${l+corner} ${t} ${top} H${r-corner} Q${r} ${t} ${r} ${t+corner} ${right} V${b-corner} Q${r} ${b} ${r-corner} ${b} H${l+corner} Q${l} ${b} ${l} ${b-corner} V${t+corner} Q${l} ${t} ${l+corner} ${t} Z`;
}

export function createRockyTourSpotlight({onNext,onSkip,onUnavailable}) {
  const controller = new AbortController();
  const {signal} = controller;
  const root = document.createElement('div');
  root.className = 'rocky-app-tour';
  root.dir = 'rtl';
  root.hidden = true;
  root.setAttribute('popover','manual');
  root.innerHTML = `<svg class="rocky-tour-shade" aria-hidden="true"><defs><mask id="rocky-tour-mask" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse"><rect data-mask-base fill="white"/><rect data-mask-hole fill="black"/></mask></defs><rect class="rocky-tour-dim" mask="url(#rocky-tour-mask)"/><g class="rocky-tour-rings"><rect/></g></svg>
    <section class="rocky-app-tour-guide" role="region" aria-label="روكي يساعدك">
      <div class="rocky-coach-row"><div class="rocky-app-tour-character" aria-hidden="true"><img src="assets/mascot/rocky-coach.svg" alt="" width="180" height="166"></div>
      <div class="rocky-coach-copy"><div class="rocky-app-tour-bubble"><svg class="rocky-bubble-frame" aria-hidden="true" focusable="false"><path/></svg><p id="rocky-app-tour-message" role="status"></p></div>
      <div class="rocky-coach-actions"><button type="button" class="system-action system-action--primary" data-rocky-tour-next>حسنًا</button><button type="button" class="system-action rocky-tour-skip" data-rocky-tour-skip>إيقاف التلميحات</button></div></div></div>
    </section><img class="rocky-tour-gesture" src="assets/icons/guidance-click-still.svg" alt="" aria-hidden="true" hidden>`;
  document.body.append(root);

  const guide = root.querySelector('.rocky-app-tour-guide');
  const shade = root.querySelector('.rocky-tour-shade');
  const ring = root.querySelector('.rocky-tour-rings rect');
  const hole = root.querySelector('[data-mask-hole]');
  const gesture = root.querySelector('.rocky-tour-gesture');
  const bubble = root.querySelector('.rocky-app-tour-bubble');
  const bubbleFrame = bubble.querySelector('.rocky-bubble-frame');
  const messageNode = root.querySelector('#rocky-app-tour-message');
  const rocky = mountRockyCoach(root.querySelector('.rocky-app-tour-character'),signal);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let target, frame = 0, cueFrame = 0, cueTimer = 0, cueActive = false, returnFocus;
  const updateCueImage = () => {
    gesture.src = motion.matches ? 'assets/icons/guidance-click-still.svg' : 'assets/icons/guidance-click.svg';
  };
  motion.addEventListener('change',() => { if (cueActive) updateCueImage(); },{signal});

  function stopCue() {
    cueActive = false;
    clearTimeout(cueTimer);
    cancelAnimationFrame(cueFrame);
    gesture.hidden = true;
    gesture.classList.remove('is-visible');
  }

  function position() {
    frame = 0;
    if (root.hidden) return false;
    const box = visibleBox(target);
    if (!box) return false;
    const width = document.documentElement.clientWidth;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? width), bottom = top + (viewport?.height ?? innerHeight);
    shade.setAttribute('viewBox',`0 0 ${width} ${innerHeight}`);
    shade.querySelectorAll('[data-mask-base],.rocky-tour-dim').forEach(node => {
      node.setAttribute('width',width);
      node.setAttribute('height',innerHeight);
    });
    for (const rect of [ring,hole]) {
      for (const [key,value] of Object.entries({x:box.left-3,y:box.top-3,width:box.width+6,height:box.height+6,rx:12}))
        rect.setAttribute(key,String(value));
    }

    const shell = target.closest('.lesson-shell--ui-lab');
    const dialog = target.closest('dialog[open]');
    const sidebar = Boolean(shell && !dialog && width>=761);
    const bubbleWidth = bubble.offsetWidth, bubbleHeight = bubble.offsetHeight;
    const path = speechBubblePath(bubbleWidth,bubbleHeight,parseFloat(getComputedStyle(bubble).borderTopLeftRadius),sidebar);
    bubbleFrame.setAttribute('viewBox',`0 0 ${bubbleWidth} ${bubbleHeight}`);
    bubbleFrame.querySelector('path').setAttribute('d',path);

    const w = guide.offsetWidth, h = guide.offsetHeight;
    const centered = box.left+box.width/2-w/2;
    const below = box.bottom+12, above = box.top-h-12;
    const x = sidebar ? left+12 : centered;
    const y = sidebar ? (shell.querySelector('.lesson-top')?.getBoundingClientRect().bottom ?? top+52)+16
      : below+h<=bottom-8 ? below : above>=top+8 ? above : bottom-h-8;
    guide.style.left = `${clamp(x,left+8,right-w-8)}px`;
    guide.style.top = `${clamp(y,top+8,bottom-h-8)}px`;

    if (!cueActive) return true;
    // Sample only the clipped target. The hand must never point at the coach,
    // a different control, or a link inside the flashcard.
    const positions = target.matches('.lesson-flashcard-scroll')
      ? [[.77,.82],[.24,.82],[.5,.73],[.5,.4]] : [[.5,.4],[.22,.4],[.78,.4],[.5,.66]];
    const point = positions.map(([x,y]) => [box.left+box.width*x,box.top+box.height*y]).find(([x,y]) => {
      const hit = document.elementFromPoint(x,y);
      const nestedControl = hit?.closest('button,a,summary,input,textarea,select,pre,.lesson-summary-scan.is-expanded');
      return target.contains(hit) && (!nestedControl || nestedControl === target);
    });
    gesture.style.visibility = point ? '' : 'hidden';
    if (point) {
      const tipX = 223/512, tipY = 129/512;
      gesture.style.transformOrigin = `${tipX*100}% ${tipY*100}%`;
      const {width,height} = getComputedStyle(gesture);
      gesture.style.left = `${point[0]-parseFloat(width)*tipX}px`;
      gesture.style.top = `${point[1]-parseFloat(height)*tipY}px`;
    }
    return true;
  }

  function hide() {
    if (root.hidden) return;
    const restoreFocus = root.contains(document.activeElement);
    stopCue();
    rocky.stop();
    root.hidePopover?.();
    root.hidden = true;
    resize.unobserve(target);
    if (restoreFocus && returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
  }

  const queue = () => {
    if (!frame && !root.hidden) frame = requestAnimationFrame(() => {
      if (!position()) onUnavailable();
    });
  };
  const resize = new ResizeObserver(queue);
  resize.observe(guide);
  window.addEventListener('resize',queue,{signal});
  window.visualViewport?.addEventListener('resize',queue,{signal});
  window.visualViewport?.addEventListener('scroll',queue,{signal});
  document.addEventListener('scroll',queue,{signal,capture:true,passive:true});
  root.querySelector('[data-rocky-tour-next]').addEventListener('click',() => { if (!root.hidden) onNext(); },{signal});
  root.querySelector('[data-rocky-tour-skip]').addEventListener('click',() => { if (!root.hidden) onSkip(); },{signal});
  document.addEventListener('keydown',event => {
    if (event.key === 'Escape' && !root.hidden && !document.querySelector('dialog[open]')) onNext();
  },{signal});

  return {
    show({id,message,target:anchor,gesture:cueKind}) {
      if (!visibleBox(anchor)) return false;
      hide();
      target = anchor;
      const dialog = target.closest('dialog[open]');
      const parent = dialog || document.body;
      if (root.parentElement !== parent) parent.append(root);
      returnFocus = document.activeElement;
      root.dataset.tourStep = id;
      root.dataset.layout = dialog ? 'dialog' : target.closest('.lesson-shell--ui-lab') ? 'lesson' : 'home';
      root.hidden = false;
      root.showPopover?.();
      messageNode.textContent = message;
      resize.observe(target);
      if (cueKind === 'tap') {
        cueActive = true;
        gesture.hidden = false;
        updateCueImage();
        cueFrame = requestAnimationFrame(() => { if (cueActive) gesture.classList.add('is-visible'); });
        cueTimer = setTimeout(stopCue,2800);
      }
      position();
      rocky.speak({duration:Math.max(message.length*22,650),mood:'explain'});
      if (!prefersReducedMotion()) guide.animate([{opacity:0,transform:'translateY(5px)'},{opacity:1,transform:'none'}],{duration:180,easing:'ease-out'});
      return true;
    },
    hide,
    destroy(){hide();cancelAnimationFrame(frame);resize.disconnect();controller.abort();root.remove();},
  };
}
