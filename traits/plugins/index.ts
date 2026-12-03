export interface ProtocolRef {
  id: string;
  version: number;
}

export interface ComponentDescriptor {
  id: string;
  version: string;
  packageName: string;
  entrypoint: string;
  execution: "server" | "browser" | "build" | "infrastructure";
  provides: readonly ProtocolRef[];
  requires: readonly ProtocolRef[];
  dependsOn?: readonly string[];
  domains?: readonly string[];
  aspects?: readonly string[];
}

export interface ComponentSelection {
  id: string;
  version: string;
  enabled?: boolean;
}

export interface SelectionManifest {
  schemaVersion: 1;
  components: readonly ComponentSelection[];
}

export interface DependencyEdge {
  providerId: string;
  consumerId: string;
  protocol?: ProtocolRef;
}

export interface ResolvedDistribution {
  schemaVersion: 1;
  components: ComponentDescriptor[];
  bindings: Record<string, string>;
  edges: DependencyEdge[];
}
