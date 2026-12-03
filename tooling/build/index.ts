import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile, copyFile } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { buildRenderer as buildAstro } from "../../services/renderers/astro/build.ts";
import { buildRenderer as buildNunjucks } from "../../services/renderers/nunjucks/build.ts";
import { deployment, composition } from "../../deploy/enterprise/config.ts";

const root = resolve(import.meta.dir, "../..");
process.chdir(root);
const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
async function sources(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (["node_modules", ".local", ".wrangler"].includes(entry.name) || entry.name.includes(".generated.") || entry.name.endsWith(".test.ts")) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sources(path));
    else files.push(path);
  }
  return files;
}
const files = (await Promise.all(["apps", "services", "shared", "traits", "deploy", "tooling"].map(directory => sources(resolve(root, directory))))).flat();
for (const component of composition.components) {
  if (!files.includes(resolve(root, component.entrypoint))) throw new Error(`Selected component source is unavailable: ${component.id}`);
}
files.push(resolve(root, "bun.lock"), resolve(root, "package.json"), resolve(root, "tsconfig.json"));
const hashes = Object.fromEntries(await Promise.all(files.sort().map(async path => [relative(root, path), digest(await readFile(path))])));
const buildInfo = { schemaVersion: 1, version: deployment.metadata.version, configurationDigest: digest(JSON.stringify(deployment)), sourceDigest: digest(JSON.stringify(hashes)), lockDigest: hashes["bun.lock"], runtime: `bun@${Bun.version}` };
await mkdir("dist/assets/assets", { recursive: true });
await writeFile("apps/enterprise/build-info.generated.ts", `export const buildInfo = ${JSON.stringify(buildInfo)} as const;\n`);
await Promise.all([buildAstro(), buildNunjucks()]);
for (const [entrypoint, name, target] of [
  ["apps/studio/client.ts", "dist/assets/assets/studio.js", "browser"],
  ["services/browser/composer.ts", "dist/assets/assets/composer.js", "browser"],
] as const) {
  const build = await Bun.build({ entrypoints: [entrypoint], target, format: "esm", minify: true, external: ["cloudflare:workers", "node:*"], define: { "process.env.NODE_ENV": JSON.stringify("production") } });
  if (!build.success || build.outputs.length !== 1) throw new AggregateError(build.logs, `Cannot bundle ${entrypoint}`);
  await Bun.write(`${name}.tmp`, build.outputs[0]);
  await rename(`${name}.tmp`, name);
}
await copyFile("apps/studio/style.css", "dist/assets/assets/style.css");
await copyFile("apps/studio/favicon.svg", "dist/assets/assets/favicon.svg");
const publicAssets = Object.fromEntries(await Promise.all(Object.entries({ "composer.js": "text/javascript; charset=utf-8", "style.css": "text/css; charset=utf-8", "favicon.svg": "image/svg+xml" }).map(async ([filename, contentType]) => [filename, { contentType, content: await readFile(`dist/assets/assets/${filename}`, "utf8") }])));
await writeFile("apps/enterprise/assets.generated.ts", `export const publicAssets = ${JSON.stringify(publicAssets)} as const;\n`);
const worker = await Bun.build({ entrypoints: ["apps/enterprise/worker.ts"], target: "browser", format: "esm", minify: true, external: ["cloudflare:workers", "node:*"], define: { "process.env.NODE_ENV": JSON.stringify("production") } });
if (!worker.success || worker.outputs.length !== 1) throw new AggregateError(worker.logs, "Cannot bundle enterprise Worker");
await Bun.write("dist/worker.js.tmp", worker.outputs[0]);
await rename("dist/worker.js.tmp", "dist/worker.js");
const outputs = Object.fromEntries(await Promise.all(["dist/worker.js", "dist/assets/assets/studio.js", "dist/assets/assets/composer.js", "dist/assets/assets/style.css", "dist/assets/assets/favicon.svg"].map(async path => [path, digest(await readFile(path))])));
await writeFile("dist/distribution.lock.json", `${JSON.stringify({ ...buildInfo, composition, sources: hashes, outputs }, null, 2)}\n`);
console.log(JSON.stringify({ event: "distribution.built", ...buildInfo, outputs }));
