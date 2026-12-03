import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { TEACHER_REFERRAL_SCHEMA } from "../src/server/teacher-referral-schema.mjs";
import { prepareSignupEnergyWorker } from "./prepare-signup-energy-worker.mjs";

function replaceReviewedSource(source, expected, replacement) {
  const start = source.indexOf(expected);
  if (start < 0 || source.indexOf(expected, start + expected.length) !== -1) {
    throw new Error("Expected a unique integration point in the reviewed Worker bundle.");
  }
  return source.slice(0, start) + replacement + source.slice(start + expected.length);
}

export async function prepareSignupTeacherLinkWorker({ baseline, directory }) {
  // This verifies the deployed bundle's exact hash before any integration changes.
  await prepareSignupEnergyWorker({ baseline, directory });
  const currentPath = path.join(directory, "current.mjs");
  let current = await readFile(currentPath, "utf8");
  const serverImport = filename => {
    const target = path.resolve(import.meta.dirname, "../src/server", filename);
    const relative = path.relative(directory, target).split(path.sep).join("/");
    return JSON.stringify(relative.startsWith(".") ? relative : "./" + relative);
  };

  current = replaceReviewedSource(current, "t.createAccount(I)", "t.createAccount({...I,referralCode:z?.referralCode})");
  current = replaceReviewedSource(current, "path:s,password:h}){let C={username:D8(o)", "path:s,password:h,referralCode}){let C={username:D8(o)");
  // Create the referral source in the D1 batch that creates the account and its identifiers.
  const insert = `INSERT INTO referral_registration_sources (student_id,teacher_id)
    SELECT a.id,r.id FROM accounts a CROSS JOIN referral_teachers r
    WHERE a.username_normalized=? AND r.code=? AND r.active=1
    ON CONFLICT(student_id) DO NOTHING`;
  current = replaceReviewedSource(current, "try{await t.batch(v)}",
    "if(isReferralCode(referralCode))v.push(a(" + JSON.stringify(insert) + ",C.username,referralCode));try{await t.batch(v)}");
  current = replaceReviewedSource(current, "var wC=fo(uo);", "var wC=withTeacherReferrals(uo);");
  const imports = [
    `import { isReferralCode } from ${serverImport("teacher-referral-store.mjs")};`,
    `import { withTeacherReferrals } from ${serverImport("cloudflare-teacher-referrals.mjs")};`,
  ];
  await writeFile(currentPath, imports.join("\n") + "\n" + current);
  await writeFile(path.join(directory, "teacher-referrals.sql"), TEACHER_REFERRAL_SCHEMA + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [baseline, directory] = process.argv.slice(2);
  if (!baseline || !directory) {
    throw new Error("Usage: node scripts/prepare-signup-teacher-link-worker.mjs <reviewed-current-worker.mjs> <ignored-output-directory>");
  }
  await prepareSignupTeacherLinkWorker({ baseline:path.resolve(baseline), directory:path.resolve(directory) });
  console.log("Prepared an unpublished signup and teacher referral Worker with additive SQL.");
}
