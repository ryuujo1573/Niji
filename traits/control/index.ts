import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { CellDefinition, CellRelease, Composition, CompositionSnapshot, PageModel, Publication, RecordEnvelope, RecordKind, RendererId, RenderingAttestation, Tenant } from "@zako.tv/frontend-protocol";
import type { AuditEntry, DomainError, InvocationContext } from "@zako.tv/identity-protocol";

export interface RecordGuard {
  kind: RecordKind;
  id: string;
  revision: number;
}
export interface Mutation<T> {
  tenantId: string;
  kind: RecordKind;
  id: string;
  expectedRevision: number | null;
  value: T;
  audit: AuditEntry;
  guards?: RecordGuard[];
}
export interface StoreApi {
  get<T>(tenantId: string, kind: RecordKind, id: string): Promise<RecordEnvelope<T> | null>;
  list<T>(tenantId: string, kind: RecordKind): Promise<RecordEnvelope<T>[]>;
  commit<T>(mutation: Mutation<T>): Promise<RecordEnvelope<T>>;
  audit(entry: AuditEntry): Promise<void>;
  audits(tenantId: string, limit?: number): Promise<AuditEntry[]>;
}
export class Store extends Context.Service<Store, StoreApi>()("pub/Store") {}
export interface ArtifactApi {
  put(tenantId: string, digest: string, value: string): Promise<void>;
  get(tenantId: string, digest: string): Promise<string | null>;
}
export class Artifacts extends Context.Service<Artifacts, ArtifactApi>()("pub/Artifacts") {}
export interface Approval {
  snapshotId: string;
  digest: string;
  approvedBy: string;
  approvedAt: string;
}
export interface ManagementApi {
  cells(context: InvocationContext): Effect.Effect<RecordEnvelope<CellDefinition>[], DomainError>;
  createCell(context: InvocationContext, input: CellDefinition): Effect.Effect<RecordEnvelope<CellDefinition>, DomainError>;
  updateCell(context: InvocationContext, id: string, revision: number, input: CellDefinition): Effect.Effect<RecordEnvelope<CellDefinition>, DomainError>;
  release(context: InvocationContext, cellId: string): Effect.Effect<RecordEnvelope<CellRelease>, DomainError>;
  releases(context: InvocationContext): Effect.Effect<RecordEnvelope<CellRelease>[], DomainError>;
  compositions(context: InvocationContext): Effect.Effect<RecordEnvelope<Composition>[], DomainError>;
  compose(context: InvocationContext, input: Omit<Composition, "createdBy">): Effect.Effect<RecordEnvelope<Composition>, DomainError>;
  compile(context: InvocationContext, id: string): Effect.Effect<RecordEnvelope<CompositionSnapshot>, DomainError>;
  snapshots(context: InvocationContext): Effect.Effect<RecordEnvelope<CompositionSnapshot>[], DomainError>;
  approve(context: InvocationContext, snapshotId: string): Effect.Effect<RecordEnvelope<Approval>, DomainError>;
  publish(context: InvocationContext, snapshotId: string, expectedRevision: number | null): Effect.Effect<RecordEnvelope<Publication>, DomainError>;
  rollback(context: InvocationContext, expectedRevision: number): Effect.Effect<RecordEnvelope<Publication>, DomainError>;
  publication(context: InvocationContext): Effect.Effect<RecordEnvelope<Publication> | null, DomainError>;
  audits(context: InvocationContext): Effect.Effect<AuditEntry[], DomainError>;
}
export class Management extends Context.Service<Management, ManagementApi>()("pub/Management") {}
export interface Distribution {
  schemaVersion: 1;
  name: string;
  version: string;
  tenants: Tenant[];
  renderers: RendererId[];
  defaultRenderer: RendererId;
  features: { agents: boolean; approvals: boolean; audit: boolean };
}
export interface CompilerApi {
  compile(context: InvocationContext, composition: RecordEnvelope<Composition>, releases: RecordEnvelope<CellRelease>[], tenant: Tenant): Promise<CompositionSnapshot>;
  validateCell(input: CellDefinition, tenant: Tenant): void;
}
export class Compiler extends Context.Service<Compiler, CompilerApi>()("pub/Compiler") {}
export interface RenderingApi {
  prepare(snapshot: CompositionSnapshot): Promise<RenderingAttestation>;
  verify(snapshot: CompositionSnapshot): Promise<void>;
}
export class RenderedPages extends Context.Service<RenderedPages, RenderingApi>()("pub/RenderedPages") {}
export interface PublishedPage {
  model: PageModel;
  renderer: RendererId;
}
