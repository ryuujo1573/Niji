import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import type { Mutation, StoreApi } from "@zako.tv/control-protocol";
import { deployment } from "../../deploy/enterprise/config.ts";
import { createD1Store, createR2Artifacts } from "./index.ts";

const { Miniflare, convertV4MiniflareOptions } = createRequire(import.meta.resolve("wrangler"))("miniflare");
const emulator = new Miniflare(convertV4MiniflareOptions({ modules: true, script: "export default {fetch() {return new Response('local persistence tests')}}", compatibilityDate: deployment.spec.infrastructure.compatibilityDate, d1Databases: ["DB", "MIGRATION_DB"], r2Buckets: ["ARTIFACTS"] }));
let db: D1Database;
let bucket: R2Bucket;
let store: StoreApi;
const migrationSql = (file: string) => readFileSync(new URL(`../../deploy/enterprise/${file}`, import.meta.url), "utf8").split(";").map(sql => sql.trim()).filter(Boolean);
const applyMigration = (database: D1Database, file: string) => database.batch(migrationSql(file).map(sql => database.prepare(sql)));

beforeAll(async () => {
  db = await emulator.getD1Database("DB");
  bucket = await emulator.getR2Bucket("ARTIFACTS");
  const migrations = readdirSync(new URL("../../deploy/enterprise/", import.meta.url)).filter(file => file.endsWith(".sql")).sort();
  for (const file of migrations) await applyMigration(db, file);
  store = createD1Store(db);
}, 20_000);

beforeEach(async () => {
  await db.batch(["operations", "audit", "records"].map((table) => db.prepare(`DELETE FROM ${table}`)));
});
afterAll(async () => { await emulator.dispose(); });

const mutation = (operationId: string, overrides: Partial<Mutation<{ title: string }>> = {}): Mutation<{ title: string }> => {
  const id = overrides.id ?? crypto.randomUUID();
  const tenantId = overrides.tenantId ?? "alpha";
  return {
    tenantId, kind: "cell", id, expectedRevision: null, value: { title: "Original" },
    audit: { id: crypto.randomUUID(), tenantId, actorId: "alice", actorKind: "human", initiatorId: "alice", action: "cell.create", resourceId: id, outcome: "allowed", traceId: "trace", operationId, details: { requestDigest: "same-http-request" }, createdAt: new Date().toISOString() },
    ...overrides,
  };
};
const count = async (table: "records" | "operations" | "audit") => (await db.prepare(`SELECT count(*) AS count FROM ${table}`).first<{ count: number }>())!.count;

describe("D1 operation atomicity in the local emulator", () => {
  test("audit migration preserves history and indexes and rolls back a failed rebuild", async () => {
    const legacy = await emulator.getD1Database("MIGRATION_DB") as D1Database;
    await applyMigration(legacy, "schema.sql");
    const legacyStore = createD1Store(legacy);
    const entry = mutation("existing-operation", { id: "existing-resource" }).audit;
    await legacyStore.audit(entry);
    const history = await legacyStore.audits("alpha");
    const statements = migrationSql("v0002-audit-identity.sql").map(sql => legacy.prepare(sql));
    await expect(legacy.batch([...statements, legacy.prepare("INSERT INTO nonexistent_migration_table VALUES(1)")])).rejects.toThrow();
    expect(await legacyStore.audits("alpha")).toEqual(history);
    expect((await legacy.prepare("PRAGMA index_list(audit)").all<{ name: string; unique: number }>()).results.filter(index => index.unique)).toHaveLength(2);
    expect(await legacy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='audit_next'").first()).toBeNull();
    await applyMigration(legacy, "v0002-audit-identity.sql");
    expect(await legacyStore.audits("alpha")).toEqual(history);
    const indexes = (await legacy.prepare("PRAGMA index_list(audit)").all<{ name: string; unique: number }>()).results;
    expect(indexes.filter(index => index.unique)).toHaveLength(1);
    expect(indexes.map(index => index.name)).toContain("audit_tenant_time");
    expect(indexes.map(index => index.name)).toContain("audit_tenant_trace");
  });

  test("different principals can publish the same resource using the same operation key", async () => {
    const first = mutation("shared-publication-key", { kind: "publication", id: "active" });
    first.audit.action = "publication.publish";
    await store.commit(first);
    const second = mutation("shared-publication-key", { kind: "publication", id: "active", expectedRevision: 1, value: { title: "Second publisher" } });
    second.audit.actorId = "bob";
    second.audit.initiatorId = "bob";
    second.audit.action = "publication.publish";
    expect(await store.commit(second)).toMatchObject({ id: "active", revision: 2, value: { title: "Second publisher" } });
    expect(await count("records")).toBe(1);
    expect(await count("operations")).toBe(2);
    expect(await count("audit")).toBe(2);
    expect((await store.audits("alpha")).map(entry => entry.initiatorId).sort()).toEqual(["alice", "bob"]);
    expect(await store.commit(first)).toMatchObject({ revision: 1, value: { title: "Original" } });
    expect(await count("audit")).toBe(2);
  });

  test("allowed, failed and separately initiated denial events retain distinct audit identities", async () => {
    const input = mutation("reused-operation-key", { id: "target" });
    await store.commit(input);
    await store.audit({ ...input.audit, id: crypto.randomUUID(), outcome: "failed", details: { code: "REVISION_CONFLICT" } });
    const denial = { ...input.audit, id: crypto.randomUUID(), outcome: "denied" as const, details: { code: "FORBIDDEN" } };
    await store.audit(denial);
    await store.audit({ ...denial, id: crypto.randomUUID(), actorId: "bob", initiatorId: "bob" });
    await store.audit(denial);
    const entries = await store.audits("alpha");
    expect(entries).toHaveLength(4);
    expect(entries.filter(entry => entry.outcome === "allowed")).toHaveLength(1);
    expect(entries.filter(entry => entry.outcome === "failed")).toHaveLength(1);
    expect(entries.filter(entry => entry.outcome === "denied").map(entry => entry.initiatorId).sort()).toEqual(["alice", "bob"]);
  });

  test("retries with newly generated resource ids replay one original response", async () => {
    const first = await store.commit(mutation("create-once"));
    const retry = await store.commit(mutation("create-once"));
    expect(retry).toEqual(first);
    expect(await count("records")).toBe(1);
    expect(await count("operations")).toBe(1);
    expect(await count("audit")).toBe(1);
  });

  test("concurrent retries create one record, operation, and audit", async () => {
    const results = await Promise.all([store.commit(mutation("concurrent")), store.commit(mutation("concurrent"))]);
    expect(results[0]).toEqual(results[1]);
    expect(await count("records")).toBe(1);
    expect(await count("operations")).toBe(1);
    expect(await count("audit")).toBe(1);
  });

  test("a different digest under a concurrent operation key fails without a second mutation", async () => {
    const first = mutation("conflicting-request");
    const second = mutation("conflicting-request", { value: { title: "Different" } });
    second.audit.details.requestDigest = "different-http-request";
    const results = await Promise.allSettled([store.commit(first), store.commit(second)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: "IDEMPOTENCY_CONFLICT", status: 409 });
    expect(await count("records")).toBe(1);
    expect(await count("operations")).toBe(1);
    expect(await count("audit")).toBe(1);
  });

  test("replaying a create after later updates returns its historical response", async () => {
    const original = await store.commit(mutation("original-create"));
    const update = mutation("later-update", { id: original.id, expectedRevision: 1, value: { title: "Updated" } });
    update.audit.action = "cell.update";
    update.audit.details.requestDigest = "update-http-request";
    await store.commit(update);
    expect(await store.commit(mutation("original-create"))).toEqual(original);
    expect(await store.get("alpha", "cell", original.id)).toMatchObject({ revision: 2, value: { title: "Updated" } });
    expect(await count("records")).toBe(1);
  });

  test("failed authorization guards reserve neither a response nor an operation key", async () => {
    const guarded = mutation("guarded", { guards: [{ kind: "membership", id: "alice", revision: 1 }] });
    await expect(store.commit(guarded)).rejects.toMatchObject({ code: "REVISION_CONFLICT", status: 409 });
    expect(await count("operations")).toBe(0);
    expect(await count("audit")).toBe(0);
    expect(await count("records")).toBe(0);
    await db.prepare("INSERT INTO records VALUES('alpha','membership','alice',1,'{}','membership','now','now')").run();
    expect(await store.commit(guarded)).toMatchObject({ id: guarded.id, revision: 1 });
  });

  test("changed membership revisions prevent a new claim", async () => {
    await db.prepare("INSERT INTO records VALUES('alpha','membership','alice',2,'{}','membership','now','now')").run();
    await expect(store.commit(mutation("revoked", { guards: [{ kind: "membership", id: "alice", revision: 1 }] }))).rejects.toMatchObject({ status: 409 });
    expect(await count("operations")).toBe(0);
    expect(await count("audit")).toBe(0);
    expect(await count("records")).toBe(1);
  });

  test("optimistic revision contention commits only one new operation", async () => {
    const created = await store.commit(mutation("create"));
    const updates = ["update-a", "update-b"].map((operationId) => mutation(operationId, { id: created.id, expectedRevision: 1, value: { title: operationId } }));
    const results = await Promise.allSettled(updates.map((update) => store.commit(update)));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await count("operations")).toBe(2);
    expect(await count("audit")).toBe(2);
    expect(await store.get("alpha", "cell", created.id)).toMatchObject({ revision: 2 });
  });

  test("operation keys isolate tenants and initiating users", async () => {
    const otherUser = mutation("shared-operation");
    otherUser.audit.actorId = "bob";
    otherUser.audit.initiatorId = "bob";
    await Promise.all([store.commit(mutation("shared-operation")), store.commit(otherUser), store.commit(mutation("shared-operation", { tenantId: "beta" }))]);
    expect(await count("records")).toBe(3);
    expect(await count("operations")).toBe(3);
    expect(await count("audit")).toBe(3);
  });

  test("an audit constraint failure rolls back the record and operation claim", async () => {
    const input = mutation("audit-collision", { id: "target" });
    await store.audit(input.audit);
    await expect(store.commit(input)).rejects.toThrow();
    expect(await count("records")).toBe(0);
    expect(await count("operations")).toBe(0);
    expect(await count("audit")).toBe(1);
  });

  test("a skipped mutation cannot leave a fictitious stored response", async () => {
    await db.prepare("CREATE TRIGGER suppress_insert BEFORE INSERT ON records WHEN NEW.id='suppressed' BEGIN SELECT RAISE(IGNORE); END").run();
    try {
      await expect(store.commit(mutation("suppressed", { id: "suppressed" }))).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
      expect(await count("operations")).toBe(0);
      expect(await count("records")).toBe(0);
      expect(await count("audit")).toBe(0);
    } finally {
      await db.prepare("DROP TRIGGER suppress_insert").run();
    }
  });

  test("a supplied digest cannot reinterpret an earlier digest-free operation", async () => {
    const input = mutation("without-digest");
    input.audit.details = {};
    const original = await store.commit(input);
    expect(await store.commit({ ...input, id: crypto.randomUUID() })).toEqual(original);
    await expect(store.commit(mutation("without-digest"))).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT", status: 409 });
  });
});

describe("immutable R2 artifact writes", () => {
  test("concurrent native conditional puts retain one content value", async () => {
    const artifacts = createR2Artifacts(bucket);
    const digest = "a".repeat(64);
    const results = await Promise.allSettled([artifacts.put("alpha", digest, '{"value":1}'), artifacts.put("alpha", digest, '{"value":2}')]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect((results.find((result) => result.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: "ARTIFACT_CONFLICT", status: 409 });
    expect(['{"value":1}', '{"value":2}']).toContain(await artifacts.get("alpha", digest) ?? "");
  });

  for (const scenario of [{ content: "same", status: null }, { content: "different", status: 409 }, { content: null, status: 503 }]) {
    test(`a lost conditional-write race verifies the winner (${scenario.content ?? "missing"})`, async () => {
      let reads = 0;
      const racingBucket = {
        get: async () => ++reads === 1 || scenario.content === null ? null : { text: async () => scenario.content },
        put: async () => null,
      } as unknown as R2Bucket;
      const result = createR2Artifacts(racingBucket).put("alpha", "b".repeat(64), "same");
      if (scenario.status) await expect(result).rejects.toMatchObject({ status: scenario.status });
      else await expect(result).resolves.toBeUndefined();
      expect(reads).toBe(2);
    });
  }
});
