import { normalizeQuestionRewardKey } from "./question-rewards.js";
import { QUESTION_JUMPS_REQUIRE_SUPER } from './free-practice.js';

export const MAX_ENERGY = 7;
export const STARTER_GEMS = 200;
// Retain old daily skip counters for stored records and cached clients. The
// separate Super jump policy owns question selection; Continue stays free.
export const QUESTION_NAVIGATION_LIMIT_ENABLED = false;
export const MAX_DAILY_SKIPS = 5;
// Legacy batch-counter units stay stable for stored records and old clients.
// New rewards are paid per solve and never use this counter to grant gems.
export const CORRECT_ANSWERS_PER_REWARD = 10;
export const CORRECT_ANSWER_GEM_REWARD = 7;
export const SUPER_TRIAL_ENABLED = false;
// Historical durations. Refills follow the calendar and new trials are disabled.
export const ENERGY_REFILL_MS = 24 * 60 * 60 * 1000;
export const SUPER_TRIAL_MS = 7 * 24 * 60 * 60 * 1000;
export const ENERGY_TIME_ZONE = "Asia/Hebron";
const calendar = new Intl.DateTimeFormat("en-CA", { timeZone:ENERGY_TIME_ZONE, year:"numeric", month:"2-digit", day:"2-digit" });
export const energyDay = now => {
  const parts = Object.fromEntries(calendar.formatToParts(new Date(now)).map(part => [part.type,part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
let cachedWindow;

export function nextEnergyReset(now) {
  const day = energyDay(now);
  if (cachedWindow?.day === day) return cachedWindow.reset;
  // Find the next local date boundary, including 23/25-hour DST days.
  let low = Math.floor(now / 1000), high = low + 27 * 60 * 60;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (energyDay(middle * 1000) === day) low = middle;
    else high = middle;
  }
  cachedWindow = { day, reset:high * 1000 };
  return cachedWindow.reset;
}

// Older server responses and browser storage use the original balance field.
export const energyBalance = saved => saved?.energy ?? saved?.hearts;

export function refillResources(saved, now = Date.now(), { allowRefill = true } = {}) {
  const balance = energyBalance(saved);
  const valid = saved && Number.isSafeInteger(balance) && balance >= 0
    && Number.isInteger(saved.gems) && saved.gems >= 0 && Number.isFinite(saved.refillAt);
  if (!valid) return { energy:MAX_ENERGY, gems:STARTER_GEMS, refillAt:now };
  const reset = allowRefill && energyDay(now) > energyDay(saved.refillAt);
  const refillAt = reset ? now : saved.refillAt;
  // Lowering the allowance must never reset gems, purchases or legacy state.
  const energy = reset ? MAX_ENERGY : Math.min(MAX_ENERGY, balance);
  const trialEndsAt = Number.isSafeInteger(saved.trialEndsAt) && saved.trialEndsAt > 0 ? saved.trialEndsAt : null;
  const explanationUnlocks = Array.isArray(saved.explanationUnlocks)
    ? [...new Set(saved.explanationUnlocks.filter(key => typeof key === "string").map(normalizeQuestionRewardKey))] : [];
  const navigationRefillAt = Number.isFinite(saved.navigationRefillAt) ? saved.navigationRefillAt : refillAt;
  const navigationReset = allowRefill && energyDay(now) > energyDay(navigationRefillAt);
  const navigationRemaining = navigationReset || !Number.isInteger(saved.navigationRemaining)
    ? MAX_DAILY_SKIPS : Math.max(0,Math.min(MAX_DAILY_SKIPS,saved.navigationRemaining));
  return { energy, gems:saved.gems, refillAt, trialEndsAt, explanationUnlocks,
    navigationRemaining, navigationRefillAt:navigationReset ? now : navigationRefillAt,
    navigationCursors:saved.navigationCursors && typeof saved.navigationCursors === 'object'
      ? Object.fromEntries(Object.entries(saved.navigationCursors).filter(([,id]) => typeof id === 'string')) : {},
    ...(Number.isSafeInteger(saved.gemRevision) ? { gemRevision:saved.gemRevision } : {}),
    correctTowardGems:Number.isSafeInteger(saved.correctTowardGems) ? saved.correctTowardGems : 0 };
}

export function spendEnergy(saved, now = Date.now(), options = {}) {
  const state = refillResources(saved, now, options);
  return state.energy > 0 ? { ...state, energy:state.energy - 1 } : null;
}

export function resourceSnapshot(saved, subscribed = false, now = Date.now(), options = {}) {
  const state = refillResources(saved, now, options);
  return { ...state, unlimited:subscribed, navigationUnlimited:subscribed || !QUESTION_NAVIGATION_LIMIT_ENABLED && !QUESTION_JUMPS_REQUIRE_SUPER, trialEligible:SUPER_TRIAL_ENABLED,
    nextEnergyAt:subscribed || state.energy === MAX_ENERGY ? null : nextEnergyReset(Math.max(now,state.refillAt)) };
}
