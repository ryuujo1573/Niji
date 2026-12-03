export type Locale = "en" | "zh-CN" | "ja";
export type RendererId = "astro" | "nunjucks";
export type CellKind = "hero" | "counter" | "notice";
export interface Tenant {
  id: string;
  name: string;
  brandColor: string;
  locales: Locale[];
}
export interface LocalizedContent {
  title: string;
  body: string;
  actionLabel?: string;
}
export interface CellDefinition {
  name: string;
  kind: CellKind;
  content: Partial<Record<Locale, LocalizedContent>>;
  initialValue?: number;
}
export interface CellRelease {
  cellId: string;
  definitionRevision: number;
  digest: string;
  definition: CellDefinition;
  createdBy: string;
  createdAt: string;
}
export interface CellInstance {
  instanceId: string;
  releaseId: string;
  renderer?: RendererId;
}
export interface Composition {
  name: string;
  title: Partial<Record<Locale, string>>;
  description: Partial<Record<Locale, string>>;
  renderer: RendererId;
  instances: CellInstance[];
  createdBy: string;
}
export interface ResolvedCell extends LocalizedContent {
  instanceId: string;
  kind: CellKind;
  initialValue?: number;
  renderer?: RendererId;
}
export interface PageModel {
  title: string;
  description: string;
  locale: Locale;
  tenant: Pick<Tenant, "id" | "name" | "brandColor">;
  releaseDigest: string;
  cells: ResolvedCell[];
}
export interface CompositionSnapshot {
  schemaVersion: 1;
  compositionId: string;
  compositionRevision: number;
  tenantId: string;
  digest: string;
  renderer: RendererId;
  pages: Partial<Record<Locale, PageModel>>;
  createdAt: string;
  createdBy: string;
  rendering?: RenderingAttestation;
}
export interface RenderingAttestation {
  bundleDigest: string;
  runtimeDigest: string;
}
export interface Publication {
  snapshotId: string;
  digest: string;
  previousSnapshotId: string | null;
  publishedBy: string;
  publishedAt: string;
}
export interface RecordEnvelope<T> {
  id: string;
  tenantId: string;
  kind: RecordKind;
  revision: number;
  value: T;
  createdAt: string;
  updatedAt: string;
}
export type RecordKind = "cell" | "release" | "composition" | "snapshot" | "approval" | "publication" | "membership" | "agent-run";
export interface Renderer {
  id: RendererId;
  renderPage: (model: PageModel) => Promise<string>;
}
