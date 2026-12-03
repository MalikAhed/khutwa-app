import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Reviewed production teacher-billing release, 148494c5-521e-41ae-ba4e-14fccdb0b19a.
// Other versions must be inspected before changing the embedded auth policy.
const REVIEWED_BUNDLE_SHA256 = "2f3692437efb164b6b4a9d3faeb3c22419c7e2e8b7ed705eda3533765d513d70";

export async function prepareSignupEnergyWorker({ baseline, directory }) {
  const bundle = await readFile(baseline);
  if (createHash("sha256").update(bundle).digest("hex") !== REVIEWED_BUNDLE_SHA256) {
    throw new Error("Expected the exact reviewed teacher-billing Worker bundle. Review the recovered current version before updating the integration.");
  }
  const source = bundle.toString("utf8");
  const authStart = source.indexOf("function Uc(t){return class extends t");
  const authEnd = source.indexOf("var Gc=50", authStart);
  if (authStart < 0 || authEnd < 0) throw new Error("Could not locate the reviewed authentication wrapper.");
  const moduleImport = file => {
    const modulePath = fileURLToPath(new URL("../src/server/" + file, import.meta.url));
    const relative = path.relative(directory, modulePath).split(path.sep).join("/");
    return JSON.stringify(relative.startsWith(".") ? relative : "./" + relative);
  };
  // Replace the wrapper at its original call site. Wrapping the exported class
  // again would still run the old signup gate and add a second device check.
  const patched = `import { withBrowserRegistration as Uc } from ${moduleImport("cloudflare-browser-registration.mjs")};\n`
    + source.slice(0, authStart) + source.slice(authEnd);
  if (["current.mjs", "entry.mjs"].some(file => path.resolve(directory, file) === path.resolve(baseline))) {
    throw new Error("Choose an output directory separate from the reviewed Worker bundle.");
  }
  await mkdir(directory, { recursive:true });
  await writeFile(path.join(directory, "current.mjs"), patched);
  await writeFile(path.join(directory, "entry.mjs"), `import original from './current.mjs';
import { withRegistrationStatus } from ${moduleImport("cloudflare-registration-status.mjs")};
import { withCloudflareEnergyResponse } from ${moduleImport("cloudflare-energy-response.mjs")};
export * from './current.mjs';
export default withCloudflareEnergyResponse(withRegistrationStatus(original));
`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [baseline, directory] = process.argv.slice(2);
  if (!baseline || !directory) throw new Error("Usage: node scripts/prepare-signup-energy-worker.mjs <reviewed-current-worker.mjs> <ignored-output-directory>");
  await prepareSignupEnergyWorker({ baseline:path.resolve(baseline), directory:path.resolve(directory) });
  console.log("Prepared an unpublished Worker candidate without a database migration.");
}
