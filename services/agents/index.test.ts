import { describe, expect, spyOn, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Agents, Model, type AgentRun, type ModelApi } from "@zako.tv/agent-protocol";
import { Management, Store, type ManagementApi, type Mutation, type StoreApi } from "@zako.tv/control-protocol";
import type { CellDefinition, RecordEnvelope, RecordKind } from "@zako.tv/frontend-protocol";
import { DomainError, type AuditEntry, type InvocationContext, type Membership, type Role } from "@zako.tv/identity-protocol";
import { createAudit } from "@zako.tv/security";
import { AgentsLive } from "./index";

class MemoryStore implements StoreApi {
  records = new Map<string, RecordEnvelope<unknown>>();
  operations = new Map<string, { digest: unknown; response: RecordEnvelope<unknown> }>();
  evidence: AuditEntry[] = [];
  beforeCommit?: (mutation: Mutation<unknown>) => void;
  key(tenant: string, kind: RecordKind, id: string) { return `${tenant}/${kind}/${id}`; }
  async get<T>(tenant: string, kind: RecordKind, id: string) { return structuredClone(this.records.get(this.key(tenant, kind, id)) as RecordEnvelope<T> | undefined ?? null); }
  async list<T>(tenant: string, kind: RecordKind) { return structuredClone([...this.records.values()].filter(record => record.tenantId === tenant && record.kind === kind) as RecordEnvelope<T>[]); }
  async commit<T>(mutation: Mutation<T>): Promise<RecordEnvelope<T>> {
    const key = `${mutation.tenantId}/${mutation.audit.initiatorId}/${mutation.audit.operationId}/${mutation.audit.action}`;
    const previousOperation = this.operations.get(key);
    if (previousOperation) {
      if (previousOperation.digest !== mutation.audit.details.requestDigest) throw new DomainError("IDEMPOTENCY_CONFLICT", "Different request", 409);
      return structuredClone(previousOperation.response as RecordEnvelope<T>);
    }
    this.beforeCommit?.(mutation);
    const recordKey = this.key(mutation.tenantId, mutation.kind, mutation.id);
    const current = this.records.get(recordKey);
    if ((current?.revision ?? null) !== mutation.expectedRevision || mutation.guards?.some(guard => this.records.get(this.key(mutation.tenantId, guard.kind, guard.id))?.revision !== guard.revision)) throw new DomainError("CONFLICT", "Revision changed", 409);
    const time = new Date().toISOString();
    const record: RecordEnvelope<T> = { tenantId: mutation.tenantId, kind: mutation.kind, id: mutation.id, revision: (current?.revision ?? 0) + 1, value: structuredClone(mutation.value), createdAt: current?.createdAt ?? time, updatedAt: time };
    this.records.set(recordKey, record);
    this.operations.set(key, { digest: mutation.audit.details.requestDigest, response: structuredClone(record) });
    this.evidence.push(structuredClone(mutation.audit));
    return structuredClone(record);
  }
  async audit(entry: AuditEntry) { this.evidence.push(structuredClone(entry)); }
  async audits(tenant: string) { return this.evidence.filter(entry => entry.tenantId === tenant); }
  membership(id: string, roles: Role[], active = true) {
    const key = this.key("acme", "membership", id);
    const now = new Date().toISOString();
    this.records.set(key, { tenantId: "acme", kind: "membership", id, revision: (this.records.get(key)?.revision ?? 0) + 1, value: { userId: id, roles, active } satisfies Membership, createdAt: now, updatedAt: now });
  }
}

const cell: CellDefinition = { name: "Welcome", kind: "hero", content: { en: { title: "Welcome", body: "Hello" } } };
const envelope = <T>(kind: RecordKind, id: string, value: T): RecordEnvelope<T> => ({ tenantId: "acme", kind, id, revision: 1, value, createdAt: "2026-10-17T00:00:00.000Z", updatedAt: "2026-10-17T00:00:00.000Z" });
const plan = (tool: string, input: Record<string, unknown> = {}) => JSON.stringify({ tool, input, explanation: "Completed requested tool" });

function fixture(response: string | string[] = plan("list_cells")) {
  const store = new MemoryStore();
  store.membership("author", ["author"]);
  store.membership("other", ["author"]);
  store.membership("viewer", ["viewer"]);
  const calls: Array<{ tool: string; context: InvocationContext }> = [];
  const unavailable = () => Effect.fail(new DomainError("UNEXPECTED", "Unexpected test command"));
  const management: ManagementApi = {
    cells: context => Effect.sync(() => { calls.push({ tool: "cells", context }); return [envelope("cell", context.initiatorId, cell)]; }),
    releases: () => Effect.succeed([envelope("release", "release-1", { cellId: "cell-1", definitionRevision: 1, digest: "digest", definition: cell, createdBy: "author", createdAt: "date" })]),
    compositions: () => Effect.succeed([envelope("composition", "composition-1", { name: "Home", title: { en: "Home" }, description: { en: "Home" }, renderer: "astro" as const, instances: [{ instanceId: "hero", releaseId: "release-1" }], createdBy: "author" })]),
    createCell: (context, input) => Effect.tryPromise({ try: () => { calls.push({ tool: "createCell", context }); return store.commit({ tenantId: context.tenantId, kind: "cell", id: "created-cell", expectedRevision: null, value: input, audit: createAudit(context, "cell.create", "created-cell", "allowed") }); }, catch: error => error as DomainError }),
    updateCell: unavailable, release: unavailable, compose: unavailable, compile: unavailable, snapshots: unavailable, approve: unavailable, publish: unavailable, rollback: unavailable, publication: unavailable, audits: unavailable,
  };
  let modelCalls = 0;
  let system = "";
  const instructions: string[] = [];
  let onGenerate: (() => void) | undefined;
  const model: ModelApi = { async generate(instruction, prompt) { modelCalls++; system = instruction; instructions.push(prompt); onGenerate?.(); return { text: Array.isArray(response) ? response[Math.min(modelCalls - 1, response.length - 1)]! : response, model: "test-model" }; } };
  const layer = AgentsLive.pipe(Layer.provide(Layer.mergeAll(Layer.succeed(Store, store), Layer.succeed(Management, management), Layer.succeed(Model, model))));
  const context = (id = "author", overrides: Partial<InvocationContext> = {}): InvocationContext => ({ tenantId: "acme", actorId: id, actorKind: "human", initiatorId: id, roles: ["author"], membershipRevision: 1, traceId: "trace", spanId: "span", operationId: "operation-1", ...overrides });
  const run = (ctx = context(), prompt = "List my cells") => Effect.runPromise(Agents.use(api => api.run(ctx, prompt)).pipe(Effect.provide(layer)));
  const failure = async (ctx = context(), prompt = "List my cells") => {
    const result = await Effect.runPromise(Agents.use(api => api.run(ctx, prompt)).pipe(Effect.result, Effect.provide(layer)));
    if (result._tag !== "Failure") throw new Error("Expected failure");
    return result.failure;
  };
  return { store, management, model, calls, context, run, failure, instructions, modelCalls: () => modelCalls, system: () => system, onGenerate: (fn: () => void) => { onGenerate = fn; } };
}

describe("agent delegation", () => {
  test("one DTO correction creates one cell and one domain audit under the original claimed run", async () => {
    const f = fixture([plan("create_cell", { cell }), plan("create_cell", cell as unknown as Record<string, unknown>)]);
    const run = await f.run(f.context(), "Create the requested notice");
    expect(run.status).toBe("completed");
    expect(f.modelCalls()).toBe(2);
    expect(f.calls.filter(call => call.tool === "createCell")).toHaveLength(1);
    expect(f.store.evidence.filter(entry => entry.action === "cell.create")).toHaveLength(1);
    expect(f.store.evidence.filter(entry => entry.action === "agent.started")).toHaveLength(1);
    expect(f.store.evidence.filter(entry => entry.action === "agent.tool")).toHaveLength(1);
    expect(f.instructions[1]).toContain('"code":"INVALID_INPUT"');
    expect(f.instructions[1]).toContain('"tool":"create_cell","input":{"name":"Service notice"');
    expect(f.instructions[1]).not.toContain('"cell":{');
    expect(await f.run(f.context(), "Create the requested notice")).toEqual(run);
    expect(f.modelCalls()).toBe(2);
  });
  test("invalid JSON gets one correction before any tool executes", async () => {
    const f = fixture(["not valid JSON", plan("list_cells")]);
    expect((await f.run()).status).toBe("completed");
    expect(f.modelCalls()).toBe(2);
    expect(f.store.evidence.filter(entry => entry.action === "agent.tool")).toHaveLength(1);
    expect(f.instructions[1]).toContain('"code":"INVALID_MODEL_PLAN"');
  });
  test("a tool failure after validation never triggers another plan or mutation", async () => {
    const f = fixture(plan("create_cell", cell as unknown as Record<string, unknown>));
    let toolCalls = 0;
    f.management.createCell = () => { toolCalls++; return Effect.fail(new DomainError("INVALID_INPUT", "Domain validation failed")); };
    expect((await f.failure()).code).toBe("INVALID_INPUT");
    expect(f.modelCalls()).toBe(1);
    expect(toolCalls).toBe(1);
    expect(f.store.evidence.filter(entry => entry.action === "agent.tool")).toHaveLength(0);
  });
  test("unexpected provider transport failures become a typed 502 with safe stage diagnostics", async () => {
    const f = fixture();
    const diagnostics = spyOn(console, "error").mockImplementation(() => {});
    try {
      f.model.generate = async () => { throw new Error("Network connection lost: sensitive provider detail"); };
      expect(await f.failure()).toMatchObject({ code: "MODEL_UNAVAILABLE", status: 502 });
      const logged = JSON.parse(diagnostics.mock.calls[0]![0] as string);
      expect(logged).toMatchObject({ event: "agent.failed", stage: "model.generate", errorName: "Error", traceId: "trace" });
      expect(JSON.stringify(diagnostics.mock.calls)).not.toContain("sensitive provider detail");
      expect(JSON.stringify(diagnostics.mock.calls)).not.toContain("List my cells");
      expect((await f.store.list<AgentRun>("acme", "agent-run"))[0]?.value.status).toBe("failed");
    } finally { diagnostics.mockRestore(); }
  });
  test("context construction defects are diagnosed and finalized before model invocation", async () => {
    const f = fixture();
    const diagnostics = spyOn(console, "error").mockImplementation(() => {});
    try {
      f.management.releases = () => Effect.succeed([envelope("release", "broken-release", { cellId: "cell-1" } as never)]);
      expect((await f.failure()).code).toBe("INTERNAL");
      expect(f.modelCalls()).toBe(0);
      expect(JSON.parse(diagnostics.mock.calls[0]![0] as string)).toMatchObject({ stage: "context.build", errorName: "TypeError" });
      expect((await f.store.list<AgentRun>("acme", "agent-run"))[0]?.value.status).toBe("failed");
    } finally { diagnostics.mockRestore(); }
  });
  test("revalidates read tools and records delegated actor and immutable resource context", async () => {
    const f = fixture();
    const run = await f.run();
    expect(run.status).toBe("completed");
    expect(f.calls.filter(call => call.tool === "cells")).toHaveLength(2);
    expect(f.calls.at(-1)?.context).toMatchObject({ actorKind: "agent", initiatorId: "author", runId: run.id, capabilities: ["cell.read", "cell.write", "composition.write"] });
    expect(f.store.evidence.find(entry => entry.action === "agent.tool")).toMatchObject({ actorKind: "agent", runId: run.id, details: { model: "test-model", tool: "list_cells" } });
    expect(f.system()).toContain("release-1");
    expect(run).not.toHaveProperty("executionId");
    expect(run).not.toHaveProperty("requestDigest");
  });
  test("replay is principal-scoped and never re-executes a completed run", async () => {
    const f = fixture();
    const first = await f.run();
    expect(await f.run()).toEqual(first);
    const other = await f.run(f.context("other"));
    expect(other.id).not.toBe(first.id);
    expect(other.steps[0]?.output).toMatchObject([{ id: "other" }]);
    expect(f.modelCalls()).toBe(2);
    expect((await f.failure(f.context(), "Different instruction")).code).toBe("IDEMPOTENCY_CONFLICT");
    expect(f.modelCalls()).toBe(2);
  });
  test("live membership overrides forged roles and blocks revoked replay", async () => {
    const f = fixture();
    expect((await f.failure(f.context("viewer", { roles: ["admin"] }))).code).toBe("FORBIDDEN");
    await f.run();
    f.store.membership("author", ["author"], false);
    expect((await f.failure()).code).toBe("FORBIDDEN");
    expect(f.modelCalls()).toBe(1);
    expect(f.store.evidence.some(entry => entry.action === "agent.run" && entry.outcome === "denied")).toBe(true);
  });
  test("concurrent requests with one operation key execute the model only once", async () => {
    const f = fixture();
    const get = f.store.get.bind(f.store);
    let reads = 0;
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    f.store.get = async <T>(tenant: string, kind: RecordKind, id: string) => {
      if (kind !== "agent-run") return get<T>(tenant, kind, id);
      if (++reads === 2) release();
      await barrier;
      return null;
    };
    const results = await Promise.all([f.run(), f.run()]);
    expect(results[0]?.id).toBe(results[1]?.id);
    expect(f.modelCalls()).toBe(1);
    expect(f.store.evidence.filter(entry => entry.action === "agent.completed")).toHaveLength(1);
  });
  test("nested delegation cannot regain capabilities absent from its parent", async () => {
    const f = fixture(plan("create_cell", cell as unknown as Record<string, unknown>));
    expect((await f.failure(f.context("author", { actorId: "agent:parent", actorKind: "agent", capabilities: ["agent.run", "cell.read"] }))).code).toBe("FORBIDDEN_TOOL");
    expect(f.calls.some(call => call.tool === "createCell")).toBe(false);
    expect((await f.store.list<AgentRun>("acme", "agent-run"))[0]?.value.status).toBe("failed");
  });
  test("replaying a prior run cannot bypass a subsequently narrowed delegation", async () => {
    const f = fixture();
    await f.run();
    expect((await f.failure(f.context("author", { actorId: "agent:parent", actorKind: "agent", capabilities: ["agent.run"] }))).code).toBe("FORBIDDEN");
    expect(f.modelCalls()).toBe(1);
    expect(f.store.evidence.some(entry => entry.action === "agent.replay" && entry.outcome === "denied")).toBe(true);
  });
  test("malformed model tool inputs fail through the persisted failure path", async () => {
    const f = fixture(plan("create_cell", { kind: "hero" }));
    expect((await f.failure()).code).toBe("INVALID_INPUT");
    expect(f.store.evidence.some(entry => entry.action === "agent.failed")).toBe(true);
    expect((await f.store.list<AgentRun>("acme", "agent-run"))[0]?.value.status).toBe("failed");
    expect(f.calls.some(call => call.tool === "createCell")).toBe(false);
    expect(f.modelCalls()).toBe(2);
    expect(f.store.evidence.filter(entry => entry.action === "cell.create")).toHaveLength(0);
  });
  test("the model cannot invent unavailable resource IDs or publish tools", async () => {
    const unavailable = fixture(plan("compile_composition", { id: "other-tenant-composition" }));
    expect((await unavailable.failure()).code).toBe("UNAVAILABLE_RESOURCE");
    expect(unavailable.modelCalls()).toBe(1);
    const publish = fixture(plan("publish", { id: "snapshot" }));
    expect((await publish.failure()).code).toBe("FORBIDDEN_TOOL");
    expect(publish.modelCalls()).toBe(1);
    const wrappedPublish = fixture(JSON.stringify({ tool: "publish", invalid: true }));
    expect((await wrappedPublish.failure()).code).toBe("FORBIDDEN_TOOL");
    expect(wrappedPublish.modelCalls()).toBe(1);
  });
  test("terminal revocation records completed tool effects instead of hiding them", async () => {
    const f = fixture(plan("create_cell", cell as unknown as Record<string, unknown>));
    f.store.beforeCommit = mutation => { if (mutation.audit.action === "agent.completed") f.store.membership("author", ["author"], false); };
    expect((await f.failure()).code).toBe("CONFLICT");
    const failed = (await f.store.list<AgentRun>("acme", "agent-run"))[0]!.value;
    expect(failed.status).toBe("failed");
    expect(failed.steps).toHaveLength(1);
    expect(failed.steps[0]?.output).toMatchObject({ id: "created-cell" });
    expect(f.store.evidence.find(entry => entry.action === "agent.failed")?.details.completedTools).toEqual(["create_cell"]);
  });
});
