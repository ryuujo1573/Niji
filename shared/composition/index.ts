import * as Layer from "effect/Layer";
import { Compiler, type CompilerApi, type Distribution } from "@zako.tv/control-protocol";
import type { CellDefinition, CellRelease, Composition, CompositionSnapshot, Locale, PageModel, RecordEnvelope, Tenant } from "@zako.tv/frontend-protocol";
import { DomainError } from "@zako.tv/identity-protocol";
import { identifier, object, text } from "@zako.tv/security";

const locales: readonly Locale[] = ["en", "zh-CN", "ja"];
const kinds = ["hero", "counter", "notice"];
const renderers = ["astro", "nunjucks"];

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  throw new DomainError("INVALID_INPUT", "Only finite JSON values can be compiled");
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function releaseDigest(tenantId: string, release: Pick<CellRelease, "cellId" | "definitionRevision" | "definition">): Promise<string> {
  return sha256(canonicalJson({ tenantId, cellId: release.cellId, definitionRevision: release.definitionRevision, definition: release.definition }));
}

export function snapshotDigest(snapshot: CompositionSnapshot): Promise<string> {
  const { digest: _digest, rendering: _rendering, pages, ...metadata } = snapshot;
  return sha256(canonicalJson({ ...metadata, pages: Object.fromEntries(Object.entries(pages).map(([locale, page]) => {
    const { releaseDigest: _releaseDigest, ...model } = page;
    return [locale, model];
  })) }));
}

function validateTenant(tenant: Tenant): void {
  identifier(tenant.id, "Tenant ID");
  text(tenant.name, "Tenant name");
  if (!/^#[a-fA-F0-9]{6}$/.test(tenant.brandColor)) throw new DomainError("INVALID_CONFIG", "Tenant brand color must be a six-digit hexadecimal color");
  if (!Array.isArray(tenant.locales) || !tenant.locales.length || new Set(tenant.locales).size !== tenant.locales.length || tenant.locales.some((locale) => !locales.includes(locale))) {
    throw new DomainError("INVALID_CONFIG", "Tenant locales are unsupported or duplicated");
  }
}

export function validateCell(input: CellDefinition, tenant: Tenant): void {
  validateTenant(tenant);
  object(input, ["name", "kind", "content", "initialValue"], "Cell");
  text(input.name, "Cell name");
  if (!kinds.includes(input.kind)) throw new DomainError("UNSUPPORTED_CELL", "The cell kind is not supported");
  object(input.content, tenant.locales, "Localized content");
  for (const locale of tenant.locales) {
    const content = input.content[locale];
    object(content, ["title", "body", "actionLabel"], `Content for ${locale}`);
    text(content.title, `Title for ${locale}`, 240);
    text(content.body, `Body for ${locale}`, 5000);
    if (content.actionLabel !== undefined) text(content.actionLabel, `Action label for ${locale}`, 120);
  }
  if (input.initialValue !== undefined && (input.kind !== "counter" || !Number.isSafeInteger(input.initialValue) || Math.abs(input.initialValue) > 1_000_000)) {
    throw new DomainError("INVALID_INPUT", "Only counters accept a bounded integer initial value");
  }
}

export function validateComposition(input: Omit<Composition, "createdBy">, tenant: Tenant, distribution: Distribution): void {
  object(input, ["name", "title", "description", "renderer", "instances"], "Composition");
  text(input.name, "Composition name");
  if (!renderers.includes(input.renderer) || !distribution.renderers.includes(input.renderer)) throw new DomainError("UNSUPPORTED_RENDERER", "The document renderer is unavailable");
  for (const field of ["title", "description"] as const) {
    object(input[field], tenant.locales, field);
    for (const locale of tenant.locales) text(input[field][locale], `${field} for ${locale}`, field === "title" ? 240 : 1000);
  }
  if (!Array.isArray(input.instances) || !input.instances.length || input.instances.length > 12) throw new DomainError("INVALID_INPUT", "A composition needs between one and twelve cells");
  const ids = new Set<string>();
  for (const instance of input.instances) {
    object(instance, ["instanceId", "releaseId", "renderer"], "Cell instance");
    identifier(instance.instanceId, "Instance ID");
    identifier(instance.releaseId, "Release ID");
    if (ids.has(instance.instanceId)) throw new DomainError("INVALID_INPUT", "Instance IDs must be unique");
    ids.add(instance.instanceId);
    if (instance.renderer !== undefined && (!renderers.includes(instance.renderer) || !distribution.renderers.includes(instance.renderer))) {
      throw new DomainError("UNSUPPORTED_RENDERER", "A fragment renderer is unavailable");
    }
  }
}

export function compiler(distribution: Distribution): CompilerApi {
  if (distribution.schemaVersion !== 1 || !distribution.renderers.length || new Set(distribution.renderers).size !== distribution.renderers.length || !distribution.renderers.includes(distribution.defaultRenderer) || distribution.renderers.some((renderer) => !renderers.includes(renderer))) {
    throw new DomainError("INVALID_CONFIG", "The renderer distribution is invalid");
  }
  distribution.tenants.forEach(validateTenant);
  if (!distribution.tenants.length || new Set(distribution.tenants.map((tenant) => tenant.id)).size !== distribution.tenants.length) throw new DomainError("INVALID_CONFIG", "Tenant IDs must be unique");
  return {
    validateCell,
    async compile(context, composition, releases, tenant) {
      const configuredTenant = distribution.tenants.find((entry) => entry.id === tenant.id);
      if (!configuredTenant || canonicalJson(configuredTenant) !== canonicalJson(tenant) || context.tenantId !== tenant.id || composition.tenantId !== tenant.id) {
        throw new DomainError("TENANT_MISMATCH", "The composition does not belong to this tenant", 403);
      }
      if (composition.kind !== "composition" || !Number.isSafeInteger(composition.revision) || composition.revision < 1 || !Number.isFinite(Date.parse(composition.updatedAt))) throw new DomainError("INVALID_INPUT", "The composition record is invalid");
      identifier(composition.id, "Composition ID");
      const { createdBy, ...definition } = composition.value;
      identifier(createdBy, "Composition author");
      validateComposition(definition, tenant, distribution);
      const byId = new Map<string, RecordEnvelope<CellRelease>>();
      for (const release of releases) {
        if (release.tenantId !== tenant.id || release.kind !== "release") throw new DomainError("TENANT_MISMATCH", "A release does not belong to this tenant", 403);
        if (byId.has(release.id)) throw new DomainError("INVALID_INPUT", "Release records must be unique");
        identifier(release.id, "Release ID");
        identifier(release.value.cellId, "Cell ID");
        if (!Number.isSafeInteger(release.value.definitionRevision) || release.value.definitionRevision < 1) throw new DomainError("INVALID_INPUT", "The release revision is invalid");
        validateCell(release.value.definition, tenant);
        if (release.value.digest !== await releaseDigest(tenant.id, release.value)) throw new DomainError("INTEGRITY_ERROR", "The release digest does not match its immutable content", 409);
        byId.set(release.id, release);
      }
      for (const instance of definition.instances) if (!byId.has(instance.releaseId)) throw new DomainError("NOT_FOUND", "A referenced release is unavailable", 404);
      const pages: Partial<Record<Locale, PageModel>> = {};
      for (const locale of tenant.locales) {
        pages[locale] = {
          title: definition.title[locale]!, description: definition.description[locale]!, locale,
          tenant: { id: tenant.id, name: tenant.name, brandColor: tenant.brandColor }, releaseDigest: "",
          cells: definition.instances.map((instance) => {
            const release = byId.get(instance.releaseId)!.value.definition;
            return { instanceId: instance.instanceId, kind: release.kind, ...release.content[locale]!,
              ...(release.kind === "counter" ? { initialValue: release.initialValue ?? 0 } : {}),
              ...(instance.renderer ? { renderer: instance.renderer } : {}) };
          }),
        };
      }
      const snapshot: CompositionSnapshot = {
        schemaVersion: 1, compositionId: composition.id, compositionRevision: composition.revision,
        tenantId: tenant.id, digest: "", renderer: definition.renderer, pages,
        createdAt: composition.updatedAt, createdBy,
      };
      snapshot.digest = await snapshotDigest(snapshot);
      for (const page of Object.values(pages)) page.releaseDigest = snapshot.digest;
      return snapshot;
    },
  };
}

export const CompilerLive = (distribution: Distribution) => Layer.succeed(Compiler, compiler(distribution));
