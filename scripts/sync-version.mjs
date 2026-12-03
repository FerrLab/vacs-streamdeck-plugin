// Keeps the plugin manifest version in step with package.json.
//
//   node scripts/sync-version.mjs            copy package.json's x.y.z into the manifest as x.y.z.0
//   node scripts/sync-version.mjs --check    fail unless both already agree
//   node scripts/sync-version.mjs --check v1.2.3   ...and match the given release tag
//
// `npm version <x.y.z>` runs the first form for you, see the "version" script in package.json.
import { readFileSync, writeFileSync } from "node:fs";

const MANIFEST = "com.ferrlab.vacs.sdPlugin/manifest.json";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
const wanted = `${version}.0`; // Stream Deck versions have four parts

const [mode, tag] = process.argv.slice(2);
if (mode === "--check") {
    const problems = [];
    if (manifest.Version !== wanted) problems.push(`manifest.json says ${manifest.Version}, package.json says ${version}`);
    if (tag && tag !== `v${version}`) problems.push(`tag ${tag} does not match package.json version ${version}`);
    if (problems.length) {
        console.error(`version mismatch: ${problems.join("; ")}`);
        process.exit(1);
    }
    console.log(`version ok: ${version}`);
} else {
    manifest.Version = wanted;
    writeFileSync(MANIFEST, JSON.stringify(manifest, null, "\t") + "\n");
    console.log(`manifest version set to ${wanted}`);
}
