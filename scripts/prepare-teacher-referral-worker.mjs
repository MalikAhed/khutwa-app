import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TEACHER_REFERRAL_SCHEMA } from '../src/server/teacher-referral-schema.mjs';

export async function prepareTeacherReferralWorker({ baseline, directory }) {
  const source = await readFile(baseline, 'utf8');
  if (!source.includes('/api/auth/session') || !source.includes('Authentication') || !source.includes('StudentProgress')) {
    throw new Error('Expected the reviewed current Worker module with its existing account and progress integrations.');
  }
  if (source.includes('student_subscription_grants')) throw new Error('The recovered Worker already includes subscription billing. Review the current integration before wrapping it again.');
  let helper = path.relative(directory, path.resolve(import.meta.dirname, '../src/server/cloudflare-teacher-referrals.mjs')).split(path.sep).join('/');
  if (!helper.startsWith('.')) helper = './' + helper;
  await mkdir(directory, { recursive:true });
  await writeFile(path.join(directory, 'current.mjs'), source);
  await writeFile(path.join(directory, 'entry.mjs'), `import original from './current.mjs';
import { withTeacherReferrals } from ${JSON.stringify(helper)};
export * from './current.mjs';
export default withTeacherReferrals(original);
`);
  await writeFile(path.join(directory, 'teacher-referrals.sql'), TEACHER_REFERRAL_SCHEMA + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [baseline, directory] = process.argv.slice(2);
  if (!baseline || !directory) throw new Error('Usage: node scripts/prepare-teacher-referral-worker.mjs <reviewed-current-worker.mjs> <ignored-output-directory>');
  await prepareTeacherReferralWorker({ baseline:path.resolve(baseline), directory:path.resolve(directory) });
  console.log('Prepared an unpublished Worker candidate and additive SQL migration.');
}
