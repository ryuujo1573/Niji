import type { ComponentDescriptor, ComponentSelection, DependencyEdge, ProtocolRef, ResolvedDistribution } from "@zako.tv/plugin-protocol";

export class ResolutionError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "ResolutionError"; }
}

const componentId = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
const exactVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[a-zA-Z0-9]+(?:[.-][a-zA-Z0-9]+)*)?$/;
const protocolKey = (protocol: ProtocolRef) => `${protocol.id}@${protocol.version}`;
const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

function assert(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new ResolutionError(code, message);
}

function plain(value: unknown, label: string, fields: readonly string[]): asserts value is Record<string, unknown> {
  assert(value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype, "INVALID_MANIFEST", `${label} must be a plain object`);
  assert(Object.keys(value).every(key => fields.includes(key)), "INVALID_MANIFEST", `${label} contains unsupported fields`);
}

function validProtocols(value: unknown, label: string): asserts value is ProtocolRef[] {
  assert(Array.isArray(value), "INVALID_CATALOG", `${label} must be an array`);
  const keys = new Set<string>();
  for (const protocol of value) {
    plain(protocol, label, ["id", "version"]);
    assert(typeof protocol.id === "string" && componentId.test(protocol.id) && Number.isSafeInteger(protocol.version) && Number(protocol.version) > 0, "INVALID_CATALOG", `${label} must use a protocol id and positive major version`);
    const key = protocolKey(protocol as unknown as ProtocolRef);
    assert(!keys.has(key), "INVALID_CATALOG", `${label} repeats ${key}`);
    keys.add(key);
  }
}

export function resolveDistribution(manifest: unknown, catalog: readonly ComponentDescriptor[]): ResolvedDistribution {
  plain(manifest, "Composition selection", ["schemaVersion", "components"]);
  assert(manifest.schemaVersion === 1, "UNSUPPORTED_SCHEMA", "Only composition schemaVersion 1 is supported");
  assert(Array.isArray(manifest.components) && manifest.components.length > 0 && manifest.components.length <= 256, "INVALID_MANIFEST", "Select between 1 and 256 components");
  assert(Array.isArray(catalog) && catalog.length <= 512, "INVALID_CATALOG", "The component catalog exceeds its supported size");
  const byId = new Map<string, ComponentDescriptor[]>();
  for (const descriptor of catalog as readonly ComponentDescriptor[]) {
    plain(descriptor, "Component descriptor", ["id", "version", "packageName", "entrypoint", "execution", "provides", "requires", "dependsOn", "domains", "aspects"]);
    assert(typeof descriptor.id === "string" && componentId.test(descriptor.id) && typeof descriptor.version === "string" && exactVersion.test(descriptor.version), "INVALID_CATALOG", "Components require an id and exact version");
    assert(typeof descriptor.packageName === "string" && /^@[^/\s]+\/[^/\s]+$|^[a-z0-9][a-z0-9._-]*$/.test(descriptor.packageName), "INVALID_CATALOG", `${descriptor.id} requires an npm package name`);
    assert(typeof descriptor.entrypoint === "string" && descriptor.entrypoint.length > 0 && !descriptor.entrypoint.includes("\u0000"), "INVALID_CATALOG", `${descriptor.id} requires a source entrypoint`);
    assert(["server", "browser", "build", "infrastructure"].includes(descriptor.execution), "INVALID_CATALOG", `${descriptor.id} has an unsupported execution environment`);
    validProtocols(descriptor.provides, `${descriptor.id}.provides`);
    validProtocols(descriptor.requires, `${descriptor.id}.requires`);
    for (const field of ["dependsOn", "domains", "aspects"] as const) assert(descriptor[field] === undefined || Array.isArray(descriptor[field]) && descriptor[field]!.every(value => typeof value === "string" && value.length > 0) && new Set(descriptor[field]).size === descriptor[field]!.length, "INVALID_CATALOG", `${descriptor.id}.${field} must contain unique names`);
    assert(descriptor.dependsOn?.every(id => componentId.test(id)) ?? true, "INVALID_CATALOG", `${descriptor.id} has an invalid component dependency`);
    const versions = byId.get(descriptor.id) ?? [];
    assert(!versions.some(candidate => candidate.version === descriptor.version), "DUPLICATE_COMPONENT", `${descriptor.id}@${descriptor.version} appears twice in the catalog`);
    versions.push(descriptor);
    byId.set(descriptor.id, versions);
  }

  const selected = new Map<string, ComponentDescriptor>();
  const disabled = new Map<string, ComponentDescriptor>();
  const seen = new Set<string>();
  for (const selection of manifest.components) {
    plain(selection, "Component selection", ["id", "version", "enabled"]);
    assert(typeof selection.id === "string" && componentId.test(selection.id) && typeof selection.version === "string" && exactVersion.test(selection.version) && (selection.enabled === undefined || typeof selection.enabled === "boolean"), "INVALID_MANIFEST", "Select a component id, exact version, and optional boolean enabled flag");
    assert(!seen.has(selection.id), "DUPLICATE_SELECTION", `${selection.id} is selected more than once`);
    seen.add(selection.id);
    const available = byId.get(selection.id);
    assert(available, "UNKNOWN_COMPONENT", `${selection.id} is not registered in the build catalog`);
    const descriptor = available.find(candidate => candidate.version === selection.version);
    assert(descriptor, "UNSUPPORTED_COMPONENT_VERSION", `${selection.id}@${selection.version} is unavailable; registered versions: ${available.map(candidate => candidate.version).sort().join(", ")}`);
    (selection.enabled === false ? disabled : selected).set(selection.id, descriptor);
  }
  assert(selected.size > 0, "INVALID_MANIFEST", "At least one selected component must be enabled");

  const ordered = [...selected.values()].sort((left, right) => compare(left.id, right.id));
  const providers = new Map<string, ComponentDescriptor>();
  const bindings: Record<string, string> = {};
  for (const descriptor of ordered) for (const protocol of descriptor.provides) {
    const key = protocolKey(protocol);
    assert(!providers.has(key), "AMBIGUOUS_PROVIDER", `${key} is provided by both ${providers.get(key)?.id} and ${descriptor.id}; select exactly one provider`);
    providers.set(key, descriptor);
  }
  for (const key of [...providers.keys()].sort()) bindings[key] = providers.get(key)!.id;
  const edges: DependencyEdge[] = [];
  const dependencies = new Map<string, Set<string>>(ordered.map(descriptor => [descriptor.id, new Set<string>()]));
  const addDependency = (consumerId: string, providerId: string, protocol?: ProtocolRef) => {
    dependencies.get(consumerId)!.add(providerId);
    edges.push({ providerId, consumerId, ...(protocol ? { protocol: { ...protocol } } : {}) });
  };
  for (const descriptor of ordered) {
    for (const required of descriptor.requires) {
      const key = protocolKey(required);
      const provider = providers.get(key);
      if (!provider) {
        const disabledProviders = [...disabled.values()].filter(candidate => candidate.provides.some(protocol => protocolKey(protocol) === key));
        assert(disabledProviders.length === 0, "DISABLED_DEPENDENCY", `${descriptor.id} requires ${key}, but ${disabledProviders.map(candidate => candidate.id).sort().join(", ")} is disabled`);
        const incompatible = [...providers.entries()].filter(([key]) => key.startsWith(`${required.id}@`)).map(([key]) => key).sort();
        assert(incompatible.length === 0, "UNSUPPORTED_PROTOCOL_VERSION", `${descriptor.id} requires ${key}; selected providers expose ${incompatible.join(", ")}`);
        throw new ResolutionError("MISSING_PROVIDER", `${descriptor.id} requires ${key}, but no selected component provides it`);
      }
      addDependency(descriptor.id, provider.id, required);
    }
    for (const dependency of descriptor.dependsOn ?? []) {
      assert(!disabled.has(dependency), "DISABLED_DEPENDENCY", `${descriptor.id} depends on disabled component ${dependency}`);
      assert(selected.has(dependency), "MISSING_DEPENDENCY", `${descriptor.id} depends on unselected component ${dependency}`);
      addDependency(descriptor.id, dependency);
    }
  }

  const visited = new Set<string>();
  const active: string[] = [];
  const components: ComponentDescriptor[] = [];
  const visit = (id: string) => {
    if (visited.has(id)) return;
    assert(!active.includes(id), "DEPENDENCY_CYCLE", `Component dependency cycle: ${[...active.slice(active.indexOf(id)), id].join(" -> ")}`);
    active.push(id);
    for (const dependency of [...dependencies.get(id)!].sort()) visit(dependency);
    active.pop();
    visited.add(id);
    components.push(structuredClone(selected.get(id)!));
  };
  for (const descriptor of ordered) visit(descriptor.id);
  edges.sort((left, right) => compare(left.consumerId, right.consumerId) || compare(left.providerId, right.providerId) || compare(left.protocol ? protocolKey(left.protocol) : "", right.protocol ? protocolKey(right.protocol) : ""));
  return { schemaVersion: 1, components, bindings, edges };
}

export type { ComponentDescriptor, ComponentSelection, ResolvedDistribution };
