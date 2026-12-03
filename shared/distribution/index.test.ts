import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import type { ComponentDescriptor, SelectionManifest } from "@zako.tv/plugin-protocol";
import { componentCatalog } from "../../deploy/enterprise/catalog";
import { resolveDistribution, ResolutionError } from "./index";

const component = (id: string, options: Partial<ComponentDescriptor> = {}): ComponentDescriptor => ({ id, version: "0.1.0", packageName: `@zako.tv/${id}`, entrypoint: `services/${id}/index.ts`, execution: "server", provides: [], requires: [], ...options });
const select = (...ids: string[]): SelectionManifest => ({ schemaVersion: 1, components: ids.map(id => ({ id, version: "0.1.0" })) });
const protocol = { id: "store", version: 1 };
function failure(run: () => unknown): ResolutionError {
  try { run(); } catch (error) { if (error instanceof ResolutionError) return error; throw error; }
  throw new Error("Expected a resolution error");
}

describe("distribution compiler", () => {
  test("the actual enterprise catalog resolves in dependency order with existing source entrypoints", () => {
    const result = resolveDistribution(select(...componentCatalog.map(component => component.id)), componentCatalog);
    const positions = new Map(result.components.map((component, index) => [component.id, index]));
    expect(result.components).toHaveLength(componentCatalog.length);
    for (const edge of result.edges) expect(positions.get(edge.providerId)!).toBeLessThan(positions.get(edge.consumerId)!);
    for (const descriptor of result.components) expect(existsSync(new URL(`../../${descriptor.entrypoint}`, import.meta.url))).toBe(true);
    expect(result.bindings["model@1"]).toBe("model.workers-ai");
    expect(result.components.filter(component => component.packageName === "@zako.tv/persistence")).toHaveLength(2);
    expect(new Set(result.components.flatMap(component => component.domains ?? [])).size).toBe(7);
    expect(new Set(result.components.flatMap(component => component.aspects ?? [])).size).toBe(5);
  });
  test("selection and catalog order do not change the resolved graph", () => {
    const catalog = [component("consumer", { requires: [protocol] }), component("store", { provides: [protocol] }), component("browser", { execution: "browser" })];
    const before = structuredClone(catalog);
    const first = resolveDistribution(select("consumer", "store", "browser"), catalog);
    const second = resolveDistribution(select("store", "browser", "consumer"), [...catalog].reverse());
    expect(first).toEqual(second);
    expect(catalog).toEqual(before);
    first.components[0]!.version = "changed";
    expect(catalog).toEqual(before);
  });
  test("missing providers and missing explicit dependencies fail before binding", () => {
    const consumer = component("consumer", { requires: [protocol] });
    expect(failure(() => resolveDistribution(select("consumer"), [consumer])).code).toBe("MISSING_PROVIDER");
    expect(failure(() => resolveDistribution(select("consumer"), [component("consumer", { dependsOn: ["store"] })])).code).toBe("MISSING_DEPENDENCY");
  });
  test("ambiguous providers are rejected even when nobody requests the protocol", () => {
    const catalog = [component("d1", { provides: [protocol] }), component("postgres", { provides: [protocol] })];
    expect(failure(() => resolveDistribution(select("d1", "postgres"), catalog)).code).toBe("AMBIGUOUS_PROVIDER");
  });
  test("disabled selected dependencies are distinguished from unavailable providers", () => {
    const selection: SelectionManifest = { schemaVersion: 1, components: [{ id: "consumer", version: "0.1.0" }, { id: "store", version: "0.1.0", enabled: false }] };
    const store = component("store", { provides: [protocol] });
    expect(failure(() => resolveDistribution(selection, [component("consumer", { requires: [protocol] }), store])).code).toBe("DISABLED_DEPENDENCY");
    expect(failure(() => resolveDistribution(selection, [component("consumer", { dependsOn: ["store"] }), store])).code).toBe("DISABLED_DEPENDENCY");
  });
  test("component and protocol versions are checked independently", () => {
    const store = component("store", { provides: [{ id: "store", version: 2 }] });
    expect(failure(() => resolveDistribution({ schemaVersion: 1, components: [{ id: "store", version: "0.2.0" }] }, [store])).code).toBe("UNSUPPORTED_COMPONENT_VERSION");
    expect(failure(() => resolveDistribution(select("consumer", "store"), [component("consumer", { requires: [protocol] }), store])).code).toBe("UNSUPPORTED_PROTOCOL_VERSION");
    expect(failure(() => resolveDistribution({ schemaVersion: 2, components: [] }, [])).code).toBe("UNSUPPORTED_SCHEMA");
  });
  test("dependency cycles report their path across component and protocol edges", () => {
    const catalog = [component("one", { provides: [protocol], dependsOn: ["two"] }), component("two", { requires: [protocol] })];
    const error = failure(() => resolveDistribution(select("one", "two"), catalog));
    expect(error.code).toBe("DEPENDENCY_CYCLE");
    expect(error.message).toContain("one -> two -> one");
  });
  test("unknown components, duplicate selections and catalog duplicates are rejected", () => {
    const item = component("store");
    expect(failure(() => resolveDistribution(select("unknown"), [item])).code).toBe("UNKNOWN_COMPONENT");
    expect(failure(() => resolveDistribution(select("store", "store"), [item])).code).toBe("DUPLICATE_SELECTION");
    expect(failure(() => resolveDistribution(select("store"), [item, item])).code).toBe("DUPLICATE_COMPONENT");
    expect(failure(() => resolveDistribution({ schemaVersion: 1, components: [{ id: "store", version: "0.1.0", enabled: "false" }] }, [item])).code).toBe("INVALID_MANIFEST");
  });
  test("metadata never turns responsibility domains into dependency hops", () => {
    const catalog = [component("one", { domains: ["运行", "业务"], aspects: ["多租户"] }), component("two", { domains: ["权限元"], aspects: ["多租户"] })];
    const result = resolveDistribution(select("one", "two"), catalog);
    expect(result.edges).toEqual([]);
    expect(result.bindings).toEqual({});
  });
  test("optional agents can be removed without changing the management dependency graph", () => {
    const selection = { schemaVersion: 1, components: componentCatalog.map(component => ({ id: component.id, version: component.version, enabled: !["agents.default", "model.workers-ai"].includes(component.id) })) };
    const result = resolveDistribution(selection, componentCatalog);
    expect(result.bindings["agents@1"]).toBeUndefined();
    expect(result.bindings["model@1"]).toBeUndefined();
    expect(result.bindings["management@1"]).toBe("management.default");
  });
});
