import { OFFLINE_EXCEPTION_SCHEMA } from '../src/server/offline-exceptions.mjs';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { patchPaymentEntitlementsWorker } from './patch-payment-entitlements-worker.mjs';
import { PAYMENT_AGENT_SCHEMA } from '../src/server/payment-agent-keys.mjs';
import { PAYMENT_SCHEMA } from '../src/server/payment-requests.mjs';

import { TEACHER_REFERRAL_SCHEMA } from '../src/server/teacher-referral-schema.mjs';

export async function preparePaymentWorker({baseline,directory}) {
  const source = await readFile(baseline,'utf8');
  const digest = createHash('sha256').update(source).digest('hex');
  const needsPeriods = digest === '35bf92c7e6f640ada055035f4d4214cb1fda5de54a03ab1c291bba866af60f52';
  if (!needsPeriods && !['a5aafc0dc6c538c111155575e48228cf43e9fcefea7a3152ea41d1f16efbfd18',
    '8c269c476b15dc1beaa9d7c864765b34f4f1028c77d936f3ca90176c19d3abf1'].includes(digest)) {
    throw new Error('The live Worker changed. Review the new baseline before preparing payment routes.');
  }
  const modulePath = file => {
    const relative = path.relative(directory,path.resolve(import.meta.dirname,file)).split(path.sep).join('/');
    return relative.startsWith('.') ? relative : './'+relative;
  };
  const wrapper = modulePath('../src/server/cloudflare-teacher-referrals.mjs');
  const current = needsPeriods ? patchPaymentEntitlementsWorker(source,modulePath('../src/domain/subscription-periods.js')) : source;
  await mkdir(directory,{recursive:true});
  await writeFile(path.join(directory,'current.mjs'),current);
  await writeFile(path.join(directory,'entry.mjs'),`import original from './current.mjs';
import { withTeacherReferrals } from ${JSON.stringify(wrapper)};
export * from './current.mjs';
export default withTeacherReferrals(original,{paymentsOnly:true});
`);
  await writeFile(path.join(directory,'payment.sql'),[TEACHER_REFERRAL_SCHEMA,PAYMENT_SCHEMA,PAYMENT_AGENT_SCHEMA,OFFLINE_EXCEPTION_SCHEMA].join('\n')+'\n');
}
if (process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const [baseline,directory] = process.argv.slice(2);
  if (!baseline || !directory) throw new Error('Expected the existing Worker path and output directory.');
  await preparePaymentWorker({baseline:path.resolve(baseline),directory:path.resolve(directory)});
}
