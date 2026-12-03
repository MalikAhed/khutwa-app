// The operator verifies the whole source hash against the reviewed live Worker.
// Refuse stale integration points before preparing a deployable candidate.
export function patchPaymentEntitlementsWorker(source, periodsImportPath) {
  const field = 'subscriptionSubjects:pt(i.subscription_subjects)';
  if (source.split(field).length !== 3) throw new Error('Review learner and owner subscription projections in the current Worker.');
  return `import { publicPeriodFields } from ${JSON.stringify(periodsImportPath)};\n` +
    source.replaceAll(field,'...publicPeriodFields(i.subscription_subjects,pt(i.subscription_subjects))');
}
