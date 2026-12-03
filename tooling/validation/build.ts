import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

process.chdir(resolve(import.meta.dir, "../.."));
async function build() {
  const child = Bun.spawn(["bun", "tooling/build/index.ts"], { stdout: "inherit", stderr: "inherit" });
  assert.equal(await child.exited, 0, "Distribution build must succeed");
  return JSON.parse(await readFile("dist/distribution.lock.json", "utf8"));
}
const first = await build();
const second = await build();
assert.deepEqual(second, first, "The same sources and frozen lockfile must reproduce identical output digests");
await mkdir("docs/evidence", { recursive: true });
const report = { verifiedAt: new Date().toISOString(), passed: true, sourceDigest: first.sourceDigest, configurationDigest: first.configurationDigest, lockDigest: first.lockDigest, outputs: first.outputs, components: first.composition.components.map((component: { id: string; version: string }) => ({ id: component.id, version: component.version })) };
await writeFile("docs/evidence/build.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ event: "build.reproduced", sourceDigest: first.sourceDigest, outputs: Object.keys(first.outputs).length, components: report.components.length }));
