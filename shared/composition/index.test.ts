import { describe, expect, test } from "bun:test";
import type { Distribution } from "@zako.tv/control-protocol";
import type { CellDefinition, CellRelease, Composition, RecordEnvelope } from "@zako.tv/frontend-protocol";
import type { InvocationContext } from "@zako.tv/identity-protocol";
import { canonicalJson, compiler, releaseDigest, snapshotDigest } from "./index";

const distribution: Distribution = { schemaVersion: 1, name: "test", version: "1", tenants: [{ id: "acme", name: "Acme", brandColor: "#123456", locales: ["en", "ja"] }], renderers: ["astro", "nunjucks"], defaultRenderer: "astro", features: { agents: true, approvals: true, audit: true } };
const tenant = distribution.tenants[0]!;
const context: InvocationContext = { tenantId: "acme", actorId: "alice", actorKind: "human", initiatorId: "alice", roles: ["author"], membershipRevision: 1, traceId: "trace", spanId: "span", operationId: "operation" };
const cell: CellDefinition = { name: "Counter", kind: "counter", initialValue: 4, content: { en: { title: "Count", body: "English content" }, ja: { title: "数", body: "日本語" } } };
const record = <T>(kind: RecordEnvelope<T>["kind"], id: string, value: T): RecordEnvelope<T> => ({ id, tenantId: "acme", kind, revision: 1, value, createdAt: "2026-10-17T00:00:00.000Z", updatedAt: "2026-10-17T00:00:00.000Z" });
const composition = (): RecordEnvelope<Composition> => record("composition", "page", { name: "Page", title: { en: "Page", ja: "ページ" }, description: { en: "Description", ja: "説明" }, renderer: "astro", instances: [{ instanceId: "first", releaseId: "release" }, { instanceId: "second", releaseId: "release", renderer: "nunjucks" }], createdBy: "alice" });
const release = async () => {
  const value: CellRelease = { cellId: "counter", definitionRevision: 1, definition: structuredClone(cell), digest: "", createdBy: "alice", createdAt: "2026-10-17T00:00:00.000Z" };
  value.digest = await releaseDigest("acme", value);
  return record("release", "release", value);
};

describe("composition compiler", () => {
  test("canonical hashing is independent of property insertion order", () => {
    expect(canonicalJson({ z: 1, a: { c: 2, b: 3 } })).toBe(canonicalJson({ a: { b: 3, c: 2 }, z: 1 }));
    expect(() => canonicalJson({ value: Infinity })).toThrow();
  });
  test("recompilation produces the exact same snapshot and page digests", async () => {
    const engine = compiler(distribution);
    const source = composition();
    const builtRelease = await release();
    const first = await engine.compile(context, source, [builtRelease], tenant);
    const second = await engine.compile({ ...context, actorId: "bob", initiatorId: "bob" }, source, [builtRelease], tenant);
    expect(second).toEqual(first);
    expect(await snapshotDigest(first)).toBe(first.digest);
    expect(first.pages.en?.releaseDigest).toBe(first.digest);
    expect(first.pages.ja?.releaseDigest).toBe(first.digest);
    expect(first.pages.en?.cells.map((cell) => [cell.instanceId, cell.initialValue])).toEqual([["first", 4], ["second", 4]]);
  });
  test("all configured locales and supported cell fields are required", () => {
    const engine = compiler(distribution);
    expect(() => engine.validateCell({ ...cell, content: { en: cell.content.en } }, tenant)).toThrow();
    expect(() => engine.validateCell({ ...cell, kind: "arbitrary" as never }, tenant)).toThrow();
    expect(() => engine.validateCell({ ...cell, onclick: "unsafe" } as CellDefinition, tenant)).toThrow();
  });
  test("cross-tenant releases and modified release content fail", async () => {
    const engine = compiler(distribution);
    const builtRelease = await release();
    await expect(engine.compile(context, composition(), [{ ...builtRelease, tenantId: "other" }], tenant)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    builtRelease.value.definition.initialValue = 9;
    await expect(engine.compile(context, composition(), [builtRelease], tenant)).rejects.toMatchObject({ code: "INTEGRITY_ERROR" });
  });
  test("duplicate instance IDs, unsupported renderers and excessive slots fail", async () => {
    const engine = compiler(distribution);
    const builtRelease = await release();
    const duplicate = composition();
    duplicate.value.instances[1]!.instanceId = "first";
    await expect(engine.compile(context, duplicate, [builtRelease], tenant)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const unknownRenderer = composition();
    unknownRenderer.value.renderer = "next" as never;
    await expect(engine.compile(context, unknownRenderer, [builtRelease], tenant)).rejects.toMatchObject({ code: "UNSUPPORTED_RENDERER" });
    const excessive = composition();
    excessive.value.instances = Array.from({ length: 13 }, (_, index) => ({ instanceId: `instance-${index}`, releaseId: "release" }));
    await expect(engine.compile(context, excessive, [builtRelease], tenant)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
