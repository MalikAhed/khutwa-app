// A wildcard retains bundle coverage for subjects added after the purchase.
export function readSubscriptionPeriods(value) {
  try {
    const scope = typeof value === 'string' ? JSON.parse(value) : value;
    if (scope?.version !== 1 || !scope.periods || typeof scope.periods !== 'object' || Array.isArray(scope.periods)) return null;
    return Object.fromEntries(Object.entries(scope.periods)
      .filter(([,end]) => end === null || typeof end === 'string' && Number.isFinite(Date.parse(end))));
  } catch { return null; }
}

export function currentPeriodSubjects(periods, now = Date.now()) {
  const active = Object.keys(periods).filter(id => periods[id] === null || Date.parse(periods[id]) > now);
  return active.includes('*') ? null : active;
}

export function publicPeriodFields(scope, fallback, now = Date.now()) {
  const periods = readSubscriptionPeriods(scope);
  if (!periods) return {subscriptionSubjects:fallback};
  const upcoming = Object.values(periods).filter(end => end !== null && Date.parse(end) > now).sort();
  return {subscriptionSubjects:currentPeriodSubjects(periods,now),subscriptionPeriods:periods,
    // Cached older clients must reconnect when their flattened scope first changes.
    subscriptionExpiresAt:upcoming[0] || null,
    subscriptionFinalExpiresAt:Object.values(periods).includes(null) ? null : upcoming.at(-1) || null};
}
