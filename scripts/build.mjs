import { build } from "esbuild";
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const PLUGIN_DIR = "com.ferrlab.vacs.sdPlugin";

const { metafile } = await build({
    entryPoints: ["src/plugin.js"],
    bundle: true,
    platform: "node",
    target: "node20",
    format: "esm",
    outfile: `${PLUGIN_DIR}/bin/plugin.js`,
    external: ["bufferutil", "utf-8-validate"],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    legalComments: "none",
    metafile: true,
});
writeFileSync(`${PLUGIN_DIR}/bin/package.json`, JSON.stringify({ type: "module" }) + "\n");

// The packaged plugin is a copy of this project and of the libraries bundled into bin/plugin.js,
// so the license texts have to travel with it. They are written here rather than committed twice.
for (const file of ["LICENSE", "NOTICE"]) copyFileSync(file, `${PLUGIN_DIR}/${file}`);
const bundled = bundledPackages(metafile);
writeFileSync(`${PLUGIN_DIR}/THIRD-PARTY-NOTICES.txt`, thirdPartyNotices(bundled));

console.log(`build ok (bundles ${bundled.map(p => p.name).join(", ")})`);

/** The npm packages esbuild pulled into the bundle, each with its license text. */
function bundledPackages(metafile) {
    const dirs = new Set();
    for (const input of Object.keys(metafile.inputs)) {
        // Greedy up to the last node_modules, so a nested dependency resolves to its own folder.
        const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input.replaceAll("\\", "/"));
        if (match) dirs.add(match[1]);
    }
    return [...dirs]
        .map(dir => {
            const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
            const licenseFile = readdirSync(dir).find(name => /^(licen[cs]e|copying)/i.test(name));
            // A release without the license text of something it contains is not ours to ship.
            if (!licenseFile) throw new Error(`${pkg.name} is bundled but has no license file in ${dir}. Add its license text to the notices by hand or drop the dependency.`);
            const text = readFileSync(path.join(dir, licenseFile), "utf8").replaceAll("\r\n", "\n").trim();
            return { name: pkg.name, version: pkg.version, license: pkg.license ?? "see below", text };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
}

function thirdPartyNotices(packages) {
    const rule = "=".repeat(78);
    const head = [
        "Third-party software in vacs for Stream Deck",
        "",
        "bin/plugin.js contains the packages below. Each keeps its own license.",
        "For the plugin itself see LICENSE and NOTICE.",
    ];
    const sections = packages.map(p => [rule, `${p.name} ${p.version} (${p.license})`, rule, "", p.text].join("\n"));
    return [head.join("\n"), ...sections].join("\n\n") + "\n";
}
