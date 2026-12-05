import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(root, "dist");
const vendor = join(output, "vendor");
const languageOutput = join(vendor, "lang");

rmSync(output, { recursive: true, force: true });
mkdirSync(vendor, { recursive: true });
mkdirSync(languageOutput, { recursive: true });

for (const file of ["manifest.json", "background.js", "content.js", "sidebar.html", "sidebar.css"]) {
  cpSync(join(root, file), join(output, file));
}
cpSync(join(root, "icons"), join(output, "icons"), { recursive: true });

await build({
  entryPoints: [join(root, "sidebar.js")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "firefox128",
  minify: true,
  outfile: join(output, "sidebar.bundle.js")
});

const tesseractRoot = join(root, "node_modules", "tesseract.js");
const coreRoot = join(root, "node_modules", "tesseract.js-core");
cpSync(join(tesseractRoot, "dist", "worker.min.js"), join(vendor, "worker.min.js"));
for (const file of readdirSync(coreRoot).filter((name) => name.startsWith("tesseract-core-") && /\.(?:js|wasm)$/.test(name))) {
  cpSync(join(coreRoot, file), join(vendor, file));
}

const languageUrl = "https://tessdata.projectnaptha.com/4.0.0/eng.traineddata.gz";
const languageResponse = await fetch(languageUrl);
if (!languageResponse.ok) {
  throw new Error(`Could not download English OCR data (${languageResponse.status}).`);
}
writeFileSync(join(languageOutput, "eng.traineddata.gz"), Buffer.from(await languageResponse.arrayBuffer()));

console.log(`Built extension files in ${output}`);