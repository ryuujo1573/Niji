import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { wranglerEnvironment } from "../local/auth.ts";
import { deployment } from "./config.ts";

const root = resolve(import.meta.dir, "../..");
const evidencePath = resolve(root, "docs/evidence/cloud.deployment.json");
const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
const build = JSON.parse(await readFile(resolve(root, "dist/distribution.lock.json"), "utf8"));
const infrastructure = deployment.spec.infrastructure;
const outputs = JSON.parse(await readFile(resolve(root, `.alchemy/state/${deployment.metadata.name}/${infrastructure.stage}/__stack_output__.json`), "utf8"));
if (outputs.workerName !== infrastructure.workerName || outputs.databaseName !== infrastructure.databaseName || outputs.artifactBucketName !== infrastructure.artifactBucketName) throw new Error("Deployment outputs differ from the dedicated enterprise configuration");
const environment = await wranglerEnvironment();
const base = `https://api.cloudflare.com/client/v4/accounts/${environment.CLOUDFLARE_ACCOUNT_ID}`;
async function cloud(path: string, label: string, body?: unknown, scope = base) {
  const response = await fetch(scope + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${environment.CLOUDFLARE_API_TOKEN}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json() as { success: boolean; result: any };
  if (!response.ok || !payload.success) throw new Error(`${label} readback failed (${response.status})`);
  return payload.result;
}
const [healthResponse, studio, asset, settings, locks, migrations, tables] = await Promise.all([
  fetch(outputs.url + "/api/health"),
  fetch(outputs.url + "/"),
  fetch(outputs.url + "/assets/studio.js"),
  cloud(`/workers/scripts/${outputs.workerName}/settings`, "Worker settings"),
  cloud(`/r2/buckets/${outputs.artifactBucketName}/lock`, "R2 retention"),
  cloud(`/d1/database/${outputs.databaseId}/query`, "D1 migrations", { sql: "SELECT name, hash FROM __alchemy_migrations" }),
  cloud(`/d1/database/${outputs.databaseId}/query`, "D1 tables", { sql: "SELECT name FROM sqlite_master WHERE type = ?", params: ["table"] }),
]);
const health = (await healthResponse.json() as { data: any }).data;
if (!healthResponse.ok || health?.status !== "ready") throw new Error("Deployed Worker is not ready");
if (health.build.sourceDigest !== build.sourceDigest || health.build.configurationDigest !== build.configurationDigest) throw new Error("Deployed build identity differs from the captured artifact evidence");
if (!studio.ok || !asset.ok) throw new Error("Deployed Studio or static asset is unavailable");
const bindings = settings.bindings.map((binding: { name: string; type: string }) => ({ name: binding.name, type: binding.type })).sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
const expectedBindings: Record<string, string> = { AI: "ai", ARTIFACTS: "r2_bucket", ASSETS: "assets", BOOTSTRAP_SECRET: "secret_text", DB: "d1", EMAIL: "send_email", DISTRIBUTION: "plain_text", SESSION_SECRET: "secret_text" };
for (const [name, type] of Object.entries(expectedBindings)) if (!bindings.some((binding: { name: string; type: string }) => binding.name === name && binding.type === type)) throw new Error(`Deployed ${name} binding has an unexpected type`);
const requiredTables = ["records", "operations", "audit", "users", "sessions", "request_spans", "auth_attempts", "__alchemy_migrations", "invitations", "passkeys", "passkey_challenges"];
const tableNames = tables[0].results.map((row: { name: string }) => row.name) as string[];
if (requiredTables.some(name => !tableNames.includes(name))) throw new Error("Deployed D1 schema is incomplete");
if (!locks.rules.some((rule: any) => rule.id === "immutable-releases" && rule.enabled && rule.condition.type === "Age" && rule.condition.maxAgeSeconds === infrastructure.artifactRetentionDays * 86400)) throw new Error("Deployed R2 retention differs from configuration");
if (evidence.sourceDigest !== build.sourceDigest) {
  evidence.previousDeployments = [...(evidence.previousDeployments ?? []), { sourceDigest: evidence.sourceDigest, configurationDigest: evidence.configurationDigest, workerSha256: evidence.workerSha256, completedAt: evidence.completedAt ?? evidence.deploymentCompletedAt }];
  if (evidence.nativeAIWrite && !evidence.nativeAIWrite.sourceDigest) evidence.nativeAIWrite.sourceDigest = evidence.sourceDigest;
}
const emailBinding = settings.bindings.find((binding: { name: string }) => binding.name === "EMAIL");
if (!emailBinding?.allowed_sender_addresses?.includes(deployment.spec.runtime.identity.sender)) throw new Error("Deployed invitation sender restriction differs from configuration");
const routing = [];
for (const zoneName of new Set(infrastructure.routes.map(route => route.zoneName))) {
  const zones = await cloud(`/zones?name=${encodeURIComponent(zoneName)}`, "Route zone", undefined, "https://api.cloudflare.com/client/v4");
  if (zones.length !== 1) throw new Error("Worker route zone is ambiguous or unavailable");
  const routes = await cloud(`/zones/${zones[0].id}/workers/routes`, "Worker routes", undefined, "https://api.cloudflare.com/client/v4");
  for (const route of infrastructure.routes.filter(route => route.zoneName === zoneName)) {
    const actual = routes.find((actual: { pattern: string; script: string }) => actual.pattern === route.pattern && actual.script === outputs.workerName);
    if (!actual) throw new Error(`Configured Worker route is missing: ${route.pattern}`);
    routing.push({ zoneName, zoneId: zones[0].id, ...actual });
  }
}
const mounts = [];
for (const mount of deployment.spec.runtime.mounts.filter(mount => mount.origin.startsWith("https:"))) {
  const response = await fetch(`${mount.origin}${mount.basePath}/api/health`);
  const data = (await response.json() as { data: any }).data;
  if (!response.ok || data.build?.sourceDigest !== build.sourceDigest || data.build?.configurationDigest !== build.configurationDigest) throw new Error(`Application mount does not serve this build: ${mount.origin}${mount.basePath}`);
  mounts.push({ ...mount, status: response.status, buildMatches: true });
}
delete evidence.checks.loginStatus;
Object.assign(evidence, {
  status: "deployed",
  sourceDigest: build.sourceDigest,
  configurationDigest: build.configurationDigest,
  lockDigest: build.lockDigest,
  workerSha256: build.outputs["dist/worker.js"],
  buildOutputs: build.outputs,
  buildRuntime: build.runtime,
  completedAt: new Date().toISOString(),
  outputs,
  health: { httpStatus: healthResponse.status, ...health },
  checks: { ...evidence.checks, healthBuildMatches: true, databaseBindingQuery: true, studioStatus: studio.status, assetStatus: asset.status },
  resourceVerification: {
    verifiedAt: new Date().toISOString(), bindings, observability: settings.observability, artifactLocks: locks,
    baselineMigrations: migrations[0].results, tables: tableNames.filter(name => requiredTables.includes(name)).sort(),
    routes: routing, mounts,
  },
});
await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(JSON.stringify({ status: evidence.status, url: outputs.url, sourceDigest: health.build.sourceDigest, bindingsVerified: bindings.length, tablesVerified: evidence.resourceVerification.tables.length, studioStatus: studio.status, assetStatus: asset.status }));
