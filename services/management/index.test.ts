import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Artifacts, Management, RenderedPages, Store, type ArtifactApi, type Distribution, type ManagementApi, type Mutation, type RenderingApi, type StoreApi } from "@zako.tv/control-protocol";
import type { CellDefinition, CompositionSnapshot, RecordEnvelope, RecordKind } from "@zako.tv/frontend-protocol";
import { DomainError, type AuditEntry, type InvocationContext, type Membership, type Role } from "@zako.tv/identity-protocol";
import { CompilerLive, canonicalJson, sha256 } from "@zako.tv/composition";
import { ManagementLive } from "./index";

const distribution: Distribution = { schemaVersion: 1, name: "test", version: "1", tenants: ["acme", "beta"].map((id) => ({ id, name: id, brandColor: "#123456", locales: ["en", "ja"] })), renderers: ["astro", "nunjucks"], defaultRenderer: "astro", features: { agents: true, approvals: true, audit: true } };
const definition = (title = "Counter"): CellDefinition => ({ name: title, kind: "counter", initialValue: 1, content: { en: { title, body: "English" }, ja: { title, body: "日本語" } } });

class MemoryStore implements StoreApi {
  records = new Map<string, RecordEnvelope<unknown>>();
  evidence: AuditEntry[] = [];
  operations = new Map<string, RecordEnvelope<unknown>>();
  beforeCommit?: (mutation: Mutation<unknown>) => void;
  key(tenant: string, kind: RecordKind, id: string) { return `${tenant}/${kind}/${id}`; }
  async get<T>(tenant: string, kind: RecordKind, id: string) { return structuredClone(this.records.get(this.key(tenant, kind, id)) as RecordEnvelope<T> | undefined ?? null); }
  async list<T>(tenant: string, kind: RecordKind) { return structuredClone([...this.records.values()].filter((record) => record.tenantId === tenant && record.kind === kind) as RecordEnvelope<T>[]); }
  async commit<T>(mutation: Mutation<T>): Promise<RecordEnvelope<T>> {
    const operation = `${mutation.tenantId}/${mutation.audit.operationId}`;
    if (this.operations.has(operation)) return structuredClone(this.operations.get(operation) as RecordEnvelope<T>);
    const intercept = this.beforeCommit;
    this.beforeCommit = undefined;
    intercept?.(mutation);
    const key = this.key(mutation.tenantId, mutation.kind, mutation.id);
    const previous = this.records.get(key);
    if ((previous?.revision ?? null) !== mutation.expectedRevision) throw new DomainError("CONFLICT", "Record revision changed", 409);
    for (const guard of mutation.guards ?? []) if (this.records.get(this.key(mutation.tenantId, guard.kind, guard.id))?.revision !== guard.revision) throw new DomainError("CONFLICT", "Guard revision changed", 409);
    const now = new Date().toISOString();
    const record: RecordEnvelope<T> = { id: mutation.id, tenantId: mutation.tenantId, kind: mutation.kind, revision: (previous?.revision ?? 0) + 1, value: structuredClone(mutation.value), createdAt: previous?.createdAt ?? now, updatedAt: now };
    this.records.set(key, record);
    this.operations.set(operation, record);
    this.evidence.push(structuredClone(mutation.audit));
    return structuredClone(record);
  }
  async audit(entry: AuditEntry) { this.evidence.push(structuredClone(entry)); }
  async audits(tenant: string) { return structuredClone(this.evidence.filter((entry) => entry.tenantId === tenant)); }
  membership(id: string, roles: Role[], tenant = "acme", active = true) {
    const key = this.key(tenant, "membership", id);
    const revision = (this.records.get(key)?.revision ?? 0) + 1;
    this.records.set(key, { id, tenantId: tenant, kind: "membership", revision, value: { userId: id, roles, active } satisfies Membership, createdAt: "2026-10-17T00:00:00.000Z", updatedAt: "2026-10-17T00:00:00.000Z" });
  }
}

function fixture() {
  const store = new MemoryStore();
  for (const tenant of ["acme", "beta"]) {
    store.membership("author", ["author"], tenant);
    store.membership("reviewer", ["reviewer"], tenant);
    store.membership("admin", ["admin"], tenant);
    store.membership("viewer", ["viewer"], tenant);
  }
  const artifactValues = new Map<string, string>();
  const artifacts: ArtifactApi = {
    async put(tenant, digest, value) {
      const key = `${tenant}/${digest}`;
      if (artifactValues.has(key) && artifactValues.get(key) !== value) throw new DomainError("INTEGRITY_ERROR", "Immutable artifact changed", 409);
      artifactValues.set(key, value);
    },
    async get(tenant, digest) { return artifactValues.get(`${tenant}/${digest}`) ?? null; },
  };
  let runtimeDigest = "a".repeat(64);
  let renderPreparations = 0;
  const rendering: RenderingApi = {
    async prepare(snapshot) {
      renderPreparations++;
      const bundle = canonicalJson({ tenantId: snapshot.tenantId, snapshotDigest: snapshot.digest, runtimeDigest, pages: snapshot.pages });
      const bundleDigest = await sha256(bundle);
      await artifacts.put(snapshot.tenantId, bundleDigest, bundle);
      return { bundleDigest, runtimeDigest };
    },
    async verify(snapshot) {
      if (!snapshot.rendering) throw new DomainError("INTEGRITY_ERROR", "Missing render attestation", 409);
      const artifact = await artifacts.get(snapshot.tenantId, snapshot.rendering.bundleDigest);
      if (!artifact || await sha256(artifact) !== snapshot.rendering.bundleDigest) throw new DomainError("INTEGRITY_ERROR", "Missing or changed rendered bundle", 409);
      const bundle = JSON.parse(artifact);
      if (bundle.tenantId !== snapshot.tenantId || bundle.snapshotDigest !== snapshot.digest || bundle.runtimeDigest !== snapshot.rendering.runtimeDigest) throw new DomainError("INTEGRITY_ERROR", "Mismatched rendering identity", 409);
    },
  };
  const layer = ManagementLive(distribution).pipe(Layer.provide(Layer.mergeAll(Layer.succeed(Store, store), Layer.succeed(Artifacts, artifacts), Layer.succeed(RenderedPages, rendering), CompilerLive(distribution))));
  const context = (id = "author", tenantId = "acme", override: Partial<InvocationContext> = {}): InvocationContext => ({ tenantId, actorId: id, actorKind: "human", initiatorId: id, roles: [id as Role], membershipRevision: 1, traceId: "trace", spanId: "span", operationId: crypto.randomUUID(), ...override });
  const run = <T>(fn: (api: ManagementApi) => Effect.Effect<T, DomainError>) => Effect.runPromise(Management.use(fn).pipe(Effect.provide(layer)));
  const failure = async <T>(fn: (api: ManagementApi) => Effect.Effect<T, DomainError>) => {
    const result = await Effect.runPromise(Management.use(fn).pipe(Effect.result, Effect.provide(layer)));
    if (result._tag !== "Failure") throw new Error("Expected a failed effect");
    return result.failure;
  };
  const build = async (title = "Counter", author = "author") => {
    const cell = await run((api) => api.createCell(context(author), definition(title)));
    const release = await run((api) => api.release(context(author), cell.id));
    const composition = await run((api) => api.compose(context(author), { name: title, title: { en: title, ja: title }, description: { en: "Description", ja: "説明" }, renderer: "astro", instances: [{ instanceId: "one", releaseId: release.id }] }));
    const snapshot = await run((api) => api.compile(context(author), composition.id));
    return { cell, release, composition, snapshot };
  };
  return { store, context, run, failure, build, artifactValues, rendering, renderPreparations: () => renderPreparations, changeRuntime: () => { runtimeDigest = "b".repeat(64); } };
}

describe("management service", () => {
  test("new snapshots seal rendered artifacts and reuse their original runtime across platform updates", async () => {
    const f = fixture();
    const { composition, snapshot } = await f.build();
    expect(snapshot.value.rendering?.runtimeDigest).toBe("a".repeat(64));
    expect(JSON.parse(f.artifactValues.get(`acme/${snapshot.id}`)!).rendering).toEqual(snapshot.value.rendering);
    f.changeRuntime();
    const reused = await f.run(api => api.compile(f.context(), composition.id));
    expect(reused.value.rendering).toEqual(snapshot.value.rendering);
    expect(f.renderPreparations()).toBe(1);
  });
  test("a missing rendered bundle blocks approval and publication of its exact snapshot", async () => {
    const f = fixture();
    const { snapshot } = await f.build();
    await f.run(api => api.approve(f.context("reviewer"), snapshot.id));
    f.artifactValues.delete(`acme/${snapshot.value.rendering!.bundleDigest}`);
    expect((await f.failure(api => api.publish(f.context(), snapshot.id, null))).code).toBe("INTEGRITY_ERROR");
    expect((await f.failure(api => api.approve(f.context("reviewer"), snapshot.id))).code).toBe("INTEGRITY_ERROR");
    expect(await f.run(api => api.publication(f.context()))).toBeNull();
  });
  test("render preparation failure cannot commit an unrendered snapshot", async () => {
    const f = fixture();
    f.rendering.prepare = async () => { throw new DomainError("RENDER_FAILED", "Renderer unavailable", 503); };
    await expect(f.build()).rejects.toThrow("Renderer unavailable");
    expect(await f.store.list("acme", "snapshot")).toEqual([]);
    expect(f.store.evidence.some(entry => entry.action === "composition.compile" && entry.outcome === "failed")).toBe(true);
  });
  test("author, independent reviewer and publisher complete an audited release", async () => {
    const f = fixture();
    const { snapshot } = await f.build();
    await f.run((api) => api.approve(f.context("reviewer"), snapshot.id));
    const publication = await f.run((api) => api.publish(f.context(), snapshot.id, null));
    expect(publication.value.digest).toBe(snapshot.value.digest);
    expect((await f.run((api) => api.audits(f.context("reviewer")))).some((entry) => entry.action === "publication.publish" && entry.outcome === "allowed")).toBe(true);
  });
  test("live membership overrides forged roles and all reads remain tenant-scoped", async () => {
    const f = fixture();
    const { cell } = await f.build();
    expect((await f.failure((api) => api.createCell(f.context("viewer", "acme", { roles: ["admin"] }), definition()))).code).toBe("FORBIDDEN");
    expect(await f.run((api) => api.cells(f.context("author", "beta")))).toEqual([]);
    expect((await f.failure((api) => api.updateCell(f.context("author", "beta"), cell.id, 1, definition()))).code).toBe("NOT_FOUND");
  });
  test("even an admin cannot approve a snapshot they authored", async () => {
    const f = fixture();
    const { snapshot } = await f.build("Admin content", "admin");
    expect((await f.failure((api) => api.approve(f.context("admin"), snapshot.id))).code).toBe("SELF_APPROVAL");
    expect((await f.store.list("acme", "approval"))).toHaveLength(0);
  });
  test("compiling as another user does not transfer content authorship", async () => {
    const f = fixture();
    const { composition, snapshot } = await f.build("Admin content", "admin");
    const reused = await f.run((api) => api.compile(f.context("author"), composition.id));
    expect(reused.id).toBe(snapshot.id);
    expect(reused.value.createdBy).toBe("admin");
    expect((await f.failure((api) => api.approve(f.context("admin"), reused.id))).code).toBe("SELF_APPROVAL");
  });
  test("revoked approval authority blocks publication", async () => {
    const f = fixture();
    const { snapshot } = await f.build();
    await f.run((api) => api.approve(f.context("reviewer"), snapshot.id));
    f.store.membership("reviewer", ["viewer"]);
    expect((await f.failure((api) => api.publish(f.context(), snapshot.id, null))).code).toBe("APPROVAL_REVOKED");
    expect(await f.run((api) => api.publication(f.context()))).toBeNull();
  });
  test("an unpublished snapshot needs approval for its exact digest", async () => {
    const f = fixture();
    const first = await f.build("First");
    const second = await f.build("Second");
    await f.run((api) => api.approve(f.context("reviewer"), first.snapshot.id));
    expect((await f.failure((api) => api.publish(f.context(), second.snapshot.id, null))).code).toBe("APPROVAL_REQUIRED");
    expect(await f.run((api) => api.publication(f.context()))).toBeNull();
  });
  test("membership revocation between authorization and commit aborts mutation and success audit", async () => {
    const f = fixture();
    f.store.beforeCommit = () => f.store.membership("author", ["viewer"]);
    expect((await f.failure((api) => api.createCell(f.context(), definition()))).code).toBe("CONFLICT");
    expect(await f.store.list("acme", "cell")).toHaveLength(0);
    expect(f.store.evidence.some((entry) => entry.outcome === "allowed")).toBe(false);
  });
  test("approver revocation racing publication is covered by the atomic guard", async () => {
    const f = fixture();
    const { snapshot } = await f.build();
    await f.run((api) => api.approve(f.context("reviewer"), snapshot.id));
    f.store.beforeCommit = () => f.store.membership("reviewer", ["viewer"]);
    expect((await f.failure((api) => api.publish(f.context(), snapshot.id, null))).code).toBe("CONFLICT");
    expect(await f.run((api) => api.publication(f.context()))).toBeNull();
  });
  test("optimistic publication revisions and rollback preserve exact immutable snapshots", async () => {
    const f = fixture();
    const first = await f.build("First");
    const second = await f.build("Second");
    await f.run((api) => api.approve(f.context("reviewer"), first.snapshot.id));
    await f.run((api) => api.approve(f.context("reviewer"), second.snapshot.id));
    const initial = await f.run((api) => api.publish(f.context(), first.snapshot.id, null));
    expect((await f.failure((api) => api.publish(f.context(), second.snapshot.id, null))).code).toBe("CONFLICT");
    const updated = await f.run((api) => api.publish(f.context(), second.snapshot.id, initial.revision));
    const restored = await f.run((api) => api.rollback(f.context(), updated.revision));
    expect(restored.value.snapshotId).toBe(first.snapshot.id);
    expect(restored.value.digest).toBe(first.snapshot.value.digest);
    expect(await f.store.get<CompositionSnapshot>("acme", "snapshot", first.snapshot.id)).toEqual(first.snapshot);
  });
  test("snapshot artifact tampering blocks approval", async () => {
    const f = fixture();
    const { snapshot } = await f.build();
    f.artifactValues.set(`acme/${snapshot.value.digest}`, "{}");
    expect((await f.failure((api) => api.approve(f.context("reviewer"), snapshot.id))).code).toBe("INTEGRITY_ERROR");
  });
  test("publication guards the version from which its previous snapshot was calculated", async () => {
    const f = fixture();
    const first = await f.build("First");
    const second = await f.build("Second");
    await f.run((api) => api.approve(f.context("reviewer"), first.snapshot.id));
    await f.run((api) => api.approve(f.context("reviewer"), second.snapshot.id));
    await f.run((api) => api.publish(f.context(), first.snapshot.id, null));
    f.store.beforeCommit = () => {
      const key = f.store.key("acme", "publication", "active");
      const previous = f.store.records.get(key)!;
      f.store.records.set(key, { ...previous, revision: 2 });
    };
    expect((await f.failure((api) => api.publish(f.context(), second.snapshot.id, 2))).code).toBe("CONFLICT");
    expect((await f.run((api) => api.publication(f.context())))?.value.snapshotId).toBe(first.snapshot.id);
  });
  test("agents require delegated capabilities and retain initiating author identity", async () => {
    const f = fixture();
    const agent = f.context("author", "acme", { actorId: "agent:one", actorKind: "agent", capabilities: ["cell.write"], runId: "run" });
    const cell = await f.run((api) => api.createCell(agent, definition()));
    expect((await f.failure((api) => api.release({ ...agent, operationId: crypto.randomUUID() }, cell.id))).code).toBe("FORBIDDEN");
    expect(f.store.evidence[0]).toMatchObject({ actorId: "agent:one", initiatorId: "author", runId: "run" });
  });
  test("operation replay does not duplicate a created record", async () => {
    const f = fixture();
    const invocation = f.context();
    const first = await f.run((api) => api.createCell(invocation, definition()));
    const second = await f.run((api) => api.createCell(invocation, definition()));
    expect(second).toEqual(first);
    expect(await f.store.list("acme", "cell")).toHaveLength(1);
    expect(f.store.evidence).toHaveLength(1);
  });
});
