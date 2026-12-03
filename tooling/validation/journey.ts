import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import type { AuditEntry } from "../../traits/identity/index.ts";
import type { CellDefinition, CellRelease, Composition, CompositionSnapshot, Publication, RecordEnvelope } from "../../traits/frontend/index.ts";
import { createHttpClient } from "../../services/http/index.ts";

const baseURL = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const mode = new URL(baseURL).hostname === "127.0.0.1" ? "local" : "cloud";
const root = resolve(import.meta.dir, "../..");
process.chdir(root);
process.umask(0o077);
const option = (name: string, fallback: string) => process.argv[process.argv.indexOf(name) + 1] ?? fallback;
const secretsPath = process.argv.includes("--secrets-file") ? option("--secrets-file", "") : "deploy/local/.local/secrets.json";
const secrets = JSON.parse(await readFile(secretsPath, "utf8"));
const directory = `deploy/local/.local/validation`;
await mkdir(directory, { recursive: true, mode: 0o700 });
await mkdir("docs/evidence", { recursive: true });
type User = { id: string; email: string; password: string; displayName: string; memberships: { tenantId: string; roles: string[] }[] };
let users: User[];
const usersPath = `${directory}/${mode}.users.json`;
try { users = JSON.parse(await readFile(usersPath, "utf8")); }
catch {
  users = ["alpha", "beta"].flatMap(tenantId => ["author", "reviewer"].map(role => ({ id: `${tenantId}-${role}`, email: `${tenantId}-${role}@enterprise.invalid`, password: randomBytes(24).toString("base64url"), displayName: `${tenantId} ${role}`, memberships: [{ tenantId, roles: [role] }] })));
  await writeFile(usersPath, `${JSON.stringify(users)}\n`, { mode: 0o600 });
}
const evidence: { name: string; traceId?: string; status?: number; details?: unknown }[] = [];
const tokens = new Map<string, string>();
async function api<T>(name: string, path: string, options: { user?: string; method?: string; body?: unknown; status?: number; operationId?: string; headers?: Record<string, string> } = {}): Promise<T> {
  const method = options.method ?? "GET";
  const response = await fetch(`${baseURL}${path}`, { method, headers: { ...(method !== "GET" ? { "content-type": "application/json", origin: baseURL, "idempotency-key": options.operationId ?? crypto.randomUUID() } : {}), ...(options.user ? { cookie: tokens.get(options.user)! } : {}), ...options.headers }, body: method !== "GET" ? JSON.stringify(options.body ?? {}) : undefined });
  const body = await response.json() as { data: T; error?: { code: string; message: string }; traceId: string };
  assert.equal(response.status, options.status ?? (method === "POST" ? 201 : 200), `${name}: ${body.error?.code ?? ""} ${body.error?.message ?? ""}`);
  assert.match(body.traceId, /^[a-f0-9]{32}$/);
  assert.equal(response.headers.get("x-trace-id"), body.traceId);
  evidence.push({ name, traceId: body.traceId, status: response.status });
  if (path === "/api/login") {
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie, "Session cookie required");
    tokens.set(options.user!, cookie);
  }
  return body.data;
}
const health = await api<Record<string, unknown>>("Runtime health", "/api/health");
const expectedBuild = JSON.parse(await readFile("dist/distribution.lock.json", "utf8"));
assert.equal((health.build as { sourceDigest: string }).sourceDigest, expectedBuild.sourceDigest, "Runtime must serve the exact build under acceptance");
const remoteHealth = await createHttpClient({ baseURL }).request<Record<string, unknown>>({ path: "/api/health" });
assert.equal(remoteHealth.data.version, health.version);
evidence.push({ name: "Reusable HTTP RPC transport interoperates with runtime", traceId: remoteHealth.traceId, status: 200 });
const bootstrapResponse = await fetch(`${baseURL}/api/bootstrap`, { method: "POST", headers: { "content-type": "application/json", "x-bootstrap-token": secrets.BOOTSTRAP_SECRET, origin: baseURL }, body: JSON.stringify({ users }) });
assert.ok([201, 409].includes(bootstrapResponse.status), `Bootstrap failed (${bootstrapResponse.status}): ${await bootstrapResponse.text()}`);
evidence.push({ name: "Secret-gated one-time bootstrap", status: bootstrapResponse.status });
for (const user of users) await api("Password login and secure session", "/api/login", { method: "POST", user: user.id, body: { email: user.email, password: user.password }, status: 200 });
await api("Anonymous management denied", "/api/t/alpha/cells", { status: 401 });
await api("Tenant membership enforced", "/api/t/beta/cells", { user: "alpha-author", status: 403 });
await api("Cross-origin mutation denied", "/api/t/alpha/cells", { user: "alpha-author", method: "POST", headers: { origin: "https://attacker.invalid" }, status: 403 });
const suffix = crypto.randomUUID().slice(0, 8);
function definition(tenant: string, version = 1): CellDefinition {
  return { name: `${tenant} independent counter ${suffix}`, kind: "counter", initialValue: 2, content: {
    en: { title: `${tenant} count v${version}`, body: "Each front cell keeps independent state.", actionLabel: "Add one" },
    "zh-CN": { title: `${tenant} 计数 v${version}`, body: "每个前端单元独立保存状态。", actionLabel: "加一" },
    ja: { title: `${tenant} カウント v${version}`, body: "各フロントセルが独立した状態を持ちます。", actionLabel: "1 を追加" },
  } };
}
const prefix = (tenant: string) => `/api/t/${tenant}`;
const createKey = crypto.randomUUID();
const alphaCell = await api<RecordEnvelope<CellDefinition>>("Create localized front cell", `${prefix("alpha")}/cells`, { user: "alpha-author", method: "POST", body: definition("alpha"), operationId: createKey });
const replay = await api<RecordEnvelope<CellDefinition>>("Idempotent create returns original result", `${prefix("alpha")}/cells`, { user: "alpha-author", method: "POST", body: definition("alpha"), operationId: createKey });
assert.equal(replay.id, alphaCell.id);
await api("Idempotency rejects changed payload", `${prefix("alpha")}/cells`, { user: "alpha-author", method: "POST", body: definition("alpha", 2), operationId: createKey, status: 409 });
await api("Reviewer cannot author", `${prefix("alpha")}/cells`, { user: "alpha-reviewer", method: "POST", body: definition("alpha"), status: 403 });
await api("Other tenant cannot update known ID", `${prefix("beta")}/cells/${alphaCell.id}`, { user: "beta-author", method: "PATCH", body: { revision: alphaCell.revision, definition: definition("beta") }, status: 404 });
async function releaseAndCompile(tenant: string, cell: RecordEnvelope<CellDefinition>, version: number, renderer: "astro" | "nunjucks") {
  const user = `${tenant}-author`;
  const release = await api<RecordEnvelope<CellRelease>>("Register immutable FC release", `${prefix(tenant)}/cells/${cell.id}/releases`, { user, method: "POST" });
  const composition: Omit<Composition, "createdBy"> = { name: `${tenant} workspace v${version} ${suffix}`, title: { en: `${tenant} workspace v${version}`, "zh-CN": `${tenant} 工作空间 v${version}`, ja: `${tenant} ワークスペース v${version}` }, description: { en: "A composed enterprise experience", "zh-CN": "可组合的企业体验", ja: "構成可能な企業体験" }, renderer, instances: [{ instanceId: "counter-astro", releaseId: release.id, renderer: "astro" }, { instanceId: "counter-nunjucks", releaseId: release.id, renderer: "nunjucks" }] };
  const composed = await api<RecordEnvelope<Composition>>("Compose different renderer fragments", `${prefix(tenant)}/compositions`, { user, method: "POST", body: composition });
  const snapshot = await api<RecordEnvelope<CompositionSnapshot>>("Compile integrity-checked snapshot", `${prefix(tenant)}/compositions/${composed.id}/compile`, { user, method: "POST" });
  return { release, composed, snapshot };
}
const first = await releaseAndCompile("alpha", alphaCell, 1, "astro");
assert.match(first.snapshot.value.rendering?.bundleDigest ?? "", /^[a-f0-9]{64}$/);
assert.match(first.snapshot.value.rendering?.runtimeDigest ?? "", /^[a-f0-9]{64}$/);
await api("Self-approval rejected", `${prefix("alpha")}/snapshots/${first.snapshot.id}/approve`, { user: "alpha-author", method: "POST", status: 403 });
await api("Unapproved publication rejected", `${prefix("alpha")}/snapshots/${first.snapshot.id}/publish`, { user: "alpha-author", method: "POST", body: { expectedRevision: (await api<RecordEnvelope<Publication> | null>("Read publication revision", `${prefix("alpha")}/publication`, { user: "alpha-author" }))?.revision ?? null }, status: 403 });
await api("Independent reviewer approves exact digest", `${prefix("alpha")}/snapshots/${first.snapshot.id}/approve`, { user: "alpha-reviewer", method: "POST" });
let previous = await api<RecordEnvelope<Publication> | null>("Read existing publication", `${prefix("alpha")}/publication`, { user: "alpha-author" });
const firstPublication = await api<RecordEnvelope<Publication>>("Publish approved immutable snapshot", `${prefix("alpha")}/snapshots/${first.snapshot.id}/publish`, { user: "alpha-author", method: "POST", body: { expectedRevision: previous?.revision ?? null } });
const originalHTML = new Map<string, string>();
let themeDigest = "";
for (const locale of ["en", "zh-CN", "ja"]) {
  const response = await fetch(`${baseURL}/sites/alpha/${locale}`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes(`lang="${locale}"`) && html.includes(`data-tenant="alpha"`) && html.includes("data-fc-renderer=\"astro\"") && html.includes("data-fc-renderer=\"nunjucks\""));
  assert.equal((html.match(/<!doctype html>/gi) ?? []).length, 1);
  assert.equal(response.headers.get("x-release-digest"), first.snapshot.id);
  assert.equal(response.headers.get("x-render-mode"), "ssg");
  assert.equal(response.headers.get("x-runtime-digest"), first.snapshot.value.rendering!.runtimeDigest);
  const assets = [...html.matchAll(/(?:src|href)="(\/published\/alpha\/assets\/([a-f0-9]{64})\/([^"/]+))"/g)];
  assert.equal(assets.length, 4, "All public browser/theme assets must be sealed into the release");
  for (const asset of assets) {
    const archived = await fetch(`${baseURL}${asset[1]}`, { method: "HEAD" });
    assert.equal(archived.status, 200);
    assert.ok(archived.headers.get("cache-control")?.includes("immutable"));
    if (asset[3] === "theme.css") themeDigest = asset[2];
  }
  const cached = await fetch(`${baseURL}/sites/alpha/${locale}`, { headers: { "if-none-match": response.headers.get("etag")! } });
  assert.equal(cached.status, 304);
  originalHTML.set(locale, html);
  evidence.push({ name: `Sealed native rendering and assets, one document, locale ${locale}, conditional cache`, traceId: response.headers.get("x-trace-id")!, status: 200, details: { runtimeDigest: response.headers.get("x-runtime-digest"), versionedAssets: assets.length } });
}
await api("Anonymous preview is denied", `/preview/alpha/${first.snapshot.id}/en`, { status: 401 });
const otherTheme = await fetch(`${baseURL}/published/beta/assets/${themeDigest}/theme.css`);
assert.equal(otherTheme.status, 404, "Tenant theme archive must not cross namespaces");
evidence.push({ name: "Immutable theme assets remain tenant scoped", status: 404 });
await api("Stale revision rejected", `${prefix("alpha")}/cells/${alphaCell.id}`, { user: "alpha-author", method: "PATCH", body: { revision: 99, definition: definition("alpha", 2) }, status: 409 });
const updated = await api<RecordEnvelope<CellDefinition>>("Update definition without mutating old release", `${prefix("alpha")}/cells/${alphaCell.id}`, { user: "alpha-author", method: "PATCH", body: { revision: alphaCell.revision, definition: definition("alpha", 2) } });
const laterReplay = await api<RecordEnvelope<CellDefinition>>("Replay preserves original envelope after later edits", `${prefix("alpha")}/cells`, { user: "alpha-author", method: "POST", body: definition("alpha"), operationId: createKey });
assert.equal(laterReplay.revision, 1);
const second = await releaseAndCompile("alpha", updated, 2, "nunjucks");
await api("Approve replacement exact snapshot", `${prefix("alpha")}/snapshots/${second.snapshot.id}/approve`, { user: "alpha-reviewer", method: "POST" });
const secondPublication = await api<RecordEnvelope<Publication>>("Switch document owner to Nunjucks", `${prefix("alpha")}/snapshots/${second.snapshot.id}/publish`, { user: "alpha-author", method: "POST", body: { expectedRevision: firstPublication.revision } });
const replacement = await fetch(`${baseURL}/sites/alpha/en`);
assert.equal(replacement.headers.get("x-document-renderer"), "nunjucks");
assert.ok((await replacement.text()).includes("alpha workspace v2"));
const rolledBack = await api<RecordEnvelope<Publication>>("Roll back to exact prior snapshot", `${prefix("alpha")}/rollback`, { user: "alpha-author", method: "POST", body: { expectedRevision: secondPublication.revision } });
assert.equal(rolledBack.value.digest, first.snapshot.id);
for (const [locale, html] of originalHTML) assert.equal(await (await fetch(`${baseURL}/sites/alpha/${locale}`)).text(), html, "Rollback must restore exact rendered output");
const betaCell = await api<RecordEnvelope<CellDefinition>>("Create separate tenant content", `${prefix("beta")}/cells`, { user: "beta-author", method: "POST", body: definition("beta") });
const beta = await releaseAndCompile("beta", betaCell, 1, "nunjucks");
await api("Separate tenant approval", `${prefix("beta")}/snapshots/${beta.snapshot.id}/approve`, { user: "beta-reviewer", method: "POST" });
previous = await api<RecordEnvelope<Publication> | null>("Read second tenant publication", `${prefix("beta")}/publication`, { user: "beta-author" });
await api("Publish independent second tenant", `${prefix("beta")}/snapshots/${beta.snapshot.id}/publish`, { user: "beta-author", method: "POST", body: { expectedRevision: previous?.revision ?? null } });
const betaResponse = await fetch(`${baseURL}/sites/beta/en`, { headers: { "if-none-match": `"alpha:en:${first.snapshot.id}"` } });
assert.equal(betaResponse.status, 200);
const betaHTML = await betaResponse.text();
assert.ok(betaHTML.includes("beta workspace") && !betaHTML.includes("alpha workspace"));
await api("Cross-tenant snapshot cannot be approved", `${prefix("beta")}/snapshots/${first.snapshot.id}/approve`, { user: "beta-reviewer", method: "POST", status: 404 });
await api("Author cannot inspect audit", `${prefix("alpha")}/audit`, { user: "alpha-author", status: 403 });
if (process.argv.includes("--ai")) {
  const agentOperation = crypto.randomUUID();
  const agentBody = { prompt: "List the existing front cells. Use only the list_cells tool with an empty input object." };
  const agent = await api<{ id: string; status: string; model: string; steps: unknown[] }>("Actual Workers AI invokes bounded domain tool", `${prefix("alpha")}/agents`, { user: "alpha-author", method: "POST", body: agentBody, operationId: agentOperation });
  assert.equal(agent.status, "completed");
  assert.ok(agent.model.startsWith("@cf/") && agent.steps.length > 0);
  const agentReplay = await api<{ id: string }>("Agent replay preserves durable result", `${prefix("alpha")}/agents`, { user: "alpha-author", method: "POST", body: agentBody, operationId: agentOperation });
  assert.equal(agentReplay.id, agent.id);
  await api("Reviewer cannot gain agent authority", `${prefix("alpha")}/agents`, { user: "alpha-reviewer", method: "POST", body: agentBody, status: 403 });
  const proposal = await api<{ status: string; steps: { tool: string; output: RecordEnvelope<CellDefinition> }[] }>("Actual agent authors a complete localized notice through management", `${prefix("alpha")}/agents`, { user: "alpha-author", method: "POST", body: { prompt: `Create exactly one notice front cell named "Agent proposal ${suffix}". Use create_cell. Include complete en, zh-CN and ja content. English title "Agent proposal", body "Created through authorized tools". Chinese title "智能体草稿", body "通过授权工具创建". Japanese title "エージェントの下書き", body "認可されたツールで作成しました". Do not publish.` } });
  assert.equal(proposal.status, "completed");
  assert.equal(proposal.steps[0]?.tool, "create_cell");
  assert.equal(proposal.steps[0].output.tenantId, "alpha");
  assert.equal(proposal.steps[0].output.value.name, `Agent proposal ${suffix}`);
  const authoredCells = await api<RecordEnvelope<CellDefinition>[]>("Agent mutation is visible to its initiating tenant", `${prefix("alpha")}/cells`, { user: "alpha-author" });
  assert.ok(authoredCells.some(cell => cell.id === proposal.steps[0].output.id));
}
const audit = await api<AuditEntry[]>("Read tenant-scoped durable mutation audit", `${prefix("alpha")}/audit`, { user: "alpha-reviewer" });
assert.ok(audit.length > 0 && audit.every(entry => entry.tenantId === "alpha"));
assert.ok(audit.some(entry => entry.outcome === "denied") && audit.some(entry => entry.action === "publication.rollback" && entry.outcome === "allowed"));
if (process.argv.includes("--ai")) assert.ok(audit.some(entry => entry.action === "agent.tool" && entry.actorKind === "agent" && entry.runId && entry.outcome === "allowed"), "Actual agent tool must retain delegated actor and originating run");
if (process.argv.includes("--ai")) assert.ok(audit.some(entry => entry.action === "cell.create" && entry.actorKind === "agent" && entry.initiatorId === "alpha-author" && entry.runId), "Agent mutation must retain the initiating human and delegated actor");
const traces = await api<{ trace_id: string; path: string }[]>("Read correlated tenant request spans", `${prefix("alpha")}/traces`, { user: "alpha-reviewer" });
assert.ok(traces.length > 0 && traces.every(entry => entry.path.includes("/alpha/")));
assert.ok(audit.some(entry => traces.some(trace => trace.trace_id === entry.traceId)), "Audit and request spans must correlate");
const fixture = { tenantId: "alpha", publicPath: "/sites/alpha/en", previewPath: `/preview/alpha/${first.snapshot.id}/en`, counterIds: ["counter-astro", "counter-nunjucks"] };
const author = users.find(user => user.id === "alpha-author")!;
await writeFile(`${directory}/${mode}.credentials.json`, JSON.stringify({ email: author.email, password: author.password }), { mode: 0o600 });
await writeFile(`docs/evidence/${mode}.fixture.json`, `${JSON.stringify(fixture, null, 2)}\n`);
await writeFile(`docs/evidence/${mode}.journey.json`, `${JSON.stringify({ baseURL, verifiedAt: new Date().toISOString(), health, aiExecuted: process.argv.includes("--ai"), snapshotDigest: first.snapshot.id, evidence }, null, 2)}\n`);
console.log(JSON.stringify({ event: "journey.passed", mode, checks: evidence.length, aiExecuted: process.argv.includes("--ai"), evidence: `docs/evidence/${mode}.journey.json` }));
