import { build } from "esbuild";
import { writeFileSync } from "node:fs";
await build({
    entryPoints: ["src/plugin.js"],
    bundle: true,
    platform: "node",
    target: "node20",
    format: "esm",
    outfile: "com.ferrlab.vacs.sdPlugin/bin/plugin.js",
    external: ["bufferutil", "utf-8-validate"],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    legalComments: "none",
});
writeFileSync("com.ferrlab.vacs.sdPlugin/bin/package.json", JSON.stringify({ type: "module" }) + "\n");
console.log("build ok");
