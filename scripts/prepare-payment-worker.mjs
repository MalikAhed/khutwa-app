import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { patchPaymentEntitlementsWorker } from './patch-payment-entitlements-worker.mjs';
import { PAYMENT_SCHEMA } from '../src/server/payment-requests.mjs';

import { TEACHER_REFERRAL_SCHEMA } from '../src/server/teacher-referral-schema.mjs';

export async function preparePaymentWorker({baseline,directory}) {
  const source = await readFile(baseline,'utf8');
  if (createHash('sha256').update(source).digest('hex') !== '35bf92c7e6f640ada055035f4d4214cb1fda5de54a03ab1c291bba866af60f52') throw new Error('The live Worker changed. Review the new baseline before preparing payment routes.');
  if (!['student_subscription_grants','/api/auth/session','StudentProgress','referral_registration_sources'].every(marker=>source.includes(marker))
    || source.includes('CREATE TABLE IF NOT EXISTS payment_requests')) throw new Error('Expected the reviewed pre-payment billing Worker.');
  const modulePath = file => {
    const relative = path.relative(directory,path.resolve(import.meta.dirname,file)).split(path.sep).join('/');
    return relative.startsWith('.') ? relative : './'+relative;
  };
  const wrapper = modulePath('../src/server/cloudflare-teacher-referrals.mjs');
  const current = patchPaymentEntitlementsWorker(source,modulePath('../src/domain/subscription-periods.js'));
  await mkdir(directory,{recursive:true});
  await writeFile(path.join(directory,'current.mjs'),current);
  await writeFile(path.join(directory,'entry.mjs'),`import original from './current.mjs';
import { withTeacherReferrals } from ${JSON.stringify(wrapper)};
export * from './current.mjs';
export default withTeacherReferrals(original,{paymentsOnly:true});
`);
  await writeFile(path.join(directory,'payment.sql'),TEACHER_REFERRAL_SCHEMA+'\n'+PAYMENT_SCHEMA+'\n');
}
if (process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const [baseline,directory] = process.argv.slice(2);
  if (!baseline || !directory) throw new Error('Expected the existing Worker path and output directory.');
  await preparePaymentWorker({baseline:path.resolve(baseline),directory:path.resolve(directory)});
}
