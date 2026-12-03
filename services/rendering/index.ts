import type { ArtifactApi, RenderingApi } from "@zako.tv/control-protocol";
import type { CompositionSnapshot, Locale, PageModel, RendererId, RenderingAttestation } from "@zako.tv/frontend-protocol";
import { DomainError } from "@zako.tv/identity-protocol";
import { canonicalJson, sha256, snapshotDigest } from "@zako.tv/composition";
import * as astro from "@zako.tv/astro";
import * as nunjucks from "@zako.tv/nunjucks";

export type PublicAssetName = "composer.js" | "style.css" | "favicon.svg";
export type AssetName = PublicAssetName | "theme.css";
export interface AssetSource { contentType: string; content: string }
export type PublicAssets = Record<PublicAssetName, AssetSource>;
export interface ArchivedAsset extends AssetSource { schemaVersion: 1; kind: "asset"; filename: AssetName }
export interface RenderingBundle {
  schemaVersion: 1;
  snapshotId: string;
  tenantId: string;
  renderer: RendererId;
  runtimeDigest: string;
  pages: Partial<Record<Locale, string>>;
  assets: Record<string, string>;
}
export interface RenderingOptions { artifacts: ArtifactApi; runtimeDigest: string; assets: PublicAssets }
export interface RenderingService extends RenderingApi { read(snapshot: CompositionSnapshot): Promise<RenderingBundle> }

const rendererRegistry = { astro, nunjucks };
const locales: Locale[] = ["en", "zh-CN", "ja"];
const filenames: AssetName[] = ["composer.js", "style.css", "favicon.svg", "theme.css"];
const contentTypes: Record<AssetName, string> = {
  "composer.js": "text/javascript; charset=utf-8",
  "style.css": "text/css; charset=utf-8",
  "favicon.svg": "image/svg+xml",
  "theme.css": "text/css; charset=utf-8",
};
const digestPattern = /^[a-f0-9]{64}$/;
const tenantPattern = /^[a-z][a-z0-9-]{0,62}$/;
const integrity = (condition: unknown, message: string): void => {
  if (!condition) throw new DomainError("INTEGRITY_ERROR", message, 503);
};
const assetUrl = (tenantId: string, digest: string, filename: AssetName) => `/published/${tenantId}/assets/${digest}/${filename}`;

async function validateSnapshot(snapshot: CompositionSnapshot): Promise<PageModel[]> {
  integrity(snapshot.schemaVersion === 1 && tenantPattern.test(snapshot.tenantId) && digestPattern.test(snapshot.digest), "The snapshot identity is invalid");
  integrity(snapshot.renderer === "astro" || snapshot.renderer === "nunjucks", "The snapshot renderer is unsupported");
  integrity(snapshot.digest === await snapshotDigest(snapshot), "The snapshot content does not match its digest");
  const entries = Object.entries(snapshot.pages);
  integrity(entries.length > 0 && entries.every(([locale]) => locales.includes(locale as Locale)), "The snapshot locales are invalid");
  const pages = entries.map(([locale, page]) => {
    integrity(page && page.locale === locale && page.tenant.id === snapshot.tenantId && page.releaseDigest === snapshot.digest, "A page does not belong to its snapshot");
    integrity(/^#[a-fA-F0-9]{6}$/.test(page.tenant.brandColor), "The snapshot theme is invalid");
    integrity(page.cells.every((cell) => cell.renderer === undefined || cell.renderer === "astro" || cell.renderer === "nunjucks"), "A cell renderer is unsupported");
    return page;
  });
  integrity(pages.every((page) => canonicalJson(page.tenant) === canonicalJson(pages[0]!.tenant)), "The snapshot contains inconsistent tenant themes");
  return pages;
}

function validateAsset(asset: ArchivedAsset): void {
  integrity(asset && typeof asset === "object" && asset.schemaVersion === 1 && asset.kind === "asset" && filenames.includes(asset.filename), "The archived asset identity is invalid");
  integrity(asset.contentType === contentTypes[asset.filename] && typeof asset.content === "string" && asset.content.length > 0, "The archived asset content is invalid");
}

export function createRendering({ artifacts, runtimeDigest, assets }: RenderingOptions): RenderingService {
  if (!digestPattern.test(runtimeDigest)) throw new DomainError("INVALID_CONFIG", "The renderer runtime digest is invalid");
  const read = async (snapshot: CompositionSnapshot): Promise<RenderingBundle> => {
    await validateSnapshot(snapshot);
    const attestation = snapshot.rendering;
    if (!attestation) throw new DomainError("RENDERING_REQUIRED", "This legacy snapshot has no immutable rendering bundle", 409);
    integrity(digestPattern.test(attestation.bundleDigest) && digestPattern.test(attestation.runtimeDigest), "The rendering attestation is invalid");
    const content = await artifacts.get(snapshot.tenantId, attestation.bundleDigest);
    integrity(content !== null && await sha256(content!) === attestation.bundleDigest, "The rendering bundle is missing or has changed");
    let bundle: RenderingBundle;
    try { bundle = JSON.parse(content!) as RenderingBundle; }
    catch { throw new DomainError("INTEGRITY_ERROR", "The rendering bundle is invalid JSON", 503); }
    integrity(bundle && typeof bundle === "object" && canonicalJson(bundle) === content && bundle.schemaVersion === 1 && bundle.snapshotId === snapshot.digest && bundle.tenantId === snapshot.tenantId && bundle.renderer === snapshot.renderer && bundle.runtimeDigest === attestation.runtimeDigest, "The rendering bundle does not match the snapshot attestation");
    integrity(bundle.pages && canonicalJson(Object.keys(bundle.pages).sort()) === canonicalJson(Object.keys(snapshot.pages).sort()), "The rendering bundle locales do not match the snapshot");
    integrity(bundle.assets && Object.keys(bundle.assets).length === filenames.length, "The rendering bundle asset set is incomplete");
    const archivedNames = new Set<AssetName>();
    await Promise.all(Object.entries(bundle.assets).map(async ([url, digest]) => {
      integrity(digestPattern.test(digest), "The archived asset digest is invalid");
      const encoded = await artifacts.get(snapshot.tenantId, digest);
      integrity(encoded !== null && await sha256(encoded!) === digest, "An archived asset is missing or has changed");
      let asset: ArchivedAsset;
      try { asset = JSON.parse(encoded!) as ArchivedAsset; }
      catch { throw new DomainError("INTEGRITY_ERROR", "The archived asset is invalid JSON", 503); }
      validateAsset(asset);
      integrity(canonicalJson(asset) === encoded && url === assetUrl(snapshot.tenantId, digest, asset.filename), "The archived asset URL does not match its content");
      archivedNames.add(asset.filename);
    }));
    integrity(archivedNames.size === filenames.length, "The rendering bundle repeats an asset filename");
    for (const [locale, html] of Object.entries(bundle.pages)) {
      integrity(typeof html === "string" && (html.match(/<!doctype html>/gi) ?? []).length === 1 && (html.match(/<html(?:\s|>)/gi) ?? []).length === 1, "An archived page has no single document owner");
      integrity(html.includes(`lang="${locale}"`) && html.includes(`data-release="${snapshot.digest}"`) && html.includes(`data-tenant="${snapshot.tenantId}"`), "An archived page does not match its snapshot");
      integrity(Object.keys(bundle.assets).every((url) => html.includes(url)), "An archived page does not reference its complete asset set");
    }
    return bundle;
  };
  return {
    async prepare(snapshot): Promise<RenderingAttestation> {
      const models = await validateSnapshot(snapshot);
      const sources: Record<AssetName, AssetSource> = {
        ...assets,
        "theme.css": { contentType: contentTypes["theme.css"], content: `:root{--brand-color:${models[0]!.tenant.brandColor}}` },
      };
      const archived = await Promise.all(filenames.map(async (filename) => {
        const source = sources[filename];
        integrity(source !== undefined, "A required public asset is unavailable");
        const asset: ArchivedAsset = { schemaVersion: 1, kind: "asset", filename, contentType: source.contentType, content: source.content };
        validateAsset(asset);
        const content = canonicalJson(asset);
        const digest = await sha256(content);
        await artifacts.put(snapshot.tenantId, digest, content);
        return { filename, digest, url: assetUrl(snapshot.tenantId, digest, filename) };
      }));
      const urls = Object.fromEntries(archived.map(({ filename, url }) => [filename, url])) as Record<AssetName, string>;
      const assetUrls = { composer: urls["composer.js"], style: urls["style.css"], favicon: urls["favicon.svg"], theme: urls["theme.css"] };
      const pages: Partial<Record<Locale, string>> = {};
      await Promise.all(models.map(async (model) => {
        const fragments = await Promise.all(model.cells.map((cell) => rendererRegistry[cell.renderer ?? snapshot.renderer].renderCell(cell, model.locale)));
        pages[model.locale] = await rendererRegistry[snapshot.renderer].renderPage(model, fragments, assetUrls);
      }));
      const bundle: RenderingBundle = { schemaVersion: 1, snapshotId: snapshot.digest, tenantId: snapshot.tenantId, renderer: snapshot.renderer, runtimeDigest, pages, assets: Object.fromEntries(archived.map(({ url, digest }) => [url, digest])) };
      const content = canonicalJson(bundle);
      const bundleDigest = await sha256(content);
      await artifacts.put(snapshot.tenantId, bundleDigest, content);
      return { bundleDigest, runtimeDigest };
    },
    read,
    async verify(snapshot) { await read(snapshot); },
  };
}
