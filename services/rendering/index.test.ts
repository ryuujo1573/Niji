import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { ArtifactApi } from "@zako.tv/control-protocol";
import type { CompositionSnapshot, RendererId } from "@zako.tv/frontend-protocol";
import type { PublicAssets, RenderingBundle } from "./index";
import { canonicalJson, sha256, snapshotDigest } from "@zako.tv/composition";
import { buildRenderer as buildAstro } from "../renderers/astro/build";
import { buildRenderer as buildNunjucks } from "../renderers/nunjucks/build";

let createRendering: typeof import("./index").createRendering;
beforeAll(async () => {
  await Promise.all([buildAstro(), buildNunjucks()]);
  ({ createRendering } = await import("./index"));
});

const runtimeA = "a".repeat(64);
const runtimeB = "b".repeat(64);
const assets: PublicAssets = {
  "composer.js": { contentType: "text/javascript; charset=utf-8", content: "document.documentElement.dataset.composer = 'v1';" },
  "style.css": { contentType: "text/css; charset=utf-8", content: ".counter-value{color:#123456}" },
  "favicon.svg": { contentType: "image/svg+xml", content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>' },
};

function storage() {
  const content = new Map<string, string>();
  const artifacts: ArtifactApi = {
    async get(tenantId, digest) { return content.get(`${tenantId}/${digest}`) ?? null; },
    async put(tenantId, digest, value) {
      const key = `${tenantId}/${digest}`;
      if (content.has(key) && content.get(key) !== value) throw new Error("Immutable artifact conflict");
      content.set(key, value);
    },
  };
  return { artifacts, content };
}

async function fixture(renderer: RendererId = "astro"): Promise<CompositionSnapshot> {
  const snapshot: CompositionSnapshot = {
    schemaVersion: 1, compositionId: "workspace", compositionRevision: 1,
    tenantId: "alpha", digest: "", renderer, createdAt: "2026-10-17T00:00:00.000Z", createdBy: "author",
    pages: Object.fromEntries((["en", "zh-CN", "ja"] as const).map((locale) => [locale, {
      title: `Workspace ${locale}`, description: "A preserved enterprise experience", locale,
      tenant: { id: "alpha", name: "Alpha", brandColor: "#123456" }, releaseDigest: "",
      cells: [
        { instanceId: "astro-counter", kind: "counter", title: "Astro <counter>", body: "Independent & escaped", initialValue: 2, renderer: "astro" },
        { instanceId: "nunjucks-counter", kind: "counter", title: "Nunjucks counter", body: "The same release, another instance", initialValue: 2, renderer: "nunjucks" },
      ],
    }])),
  };
  snapshot.digest = await snapshotDigest(snapshot);
  for (const page of Object.values(snapshot.pages)) page.releaseDigest = snapshot.digest;
  return snapshot;
}

describe("immutable native rendering bundles", () => {
  test("archives one native document per locale with both fragment providers and all versioned assets", async () => {
    const { artifacts, content } = storage();
    const service = createRendering({ artifacts, runtimeDigest: runtimeA, assets });
    const snapshot = await fixture();
    snapshot.rendering = await service.prepare(snapshot);
    const bundle = await service.read(snapshot);
    expect(snapshot.rendering.runtimeDigest).toBe(runtimeA);
    expect(await sha256(canonicalJson(bundle))).toBe(snapshot.rendering.bundleDigest);
    expect(await snapshotDigest(snapshot)).toBe(snapshot.digest);
    expect(content.size).toBe(5);
    expect(Object.keys(bundle.pages)).toEqual(["en", "ja", "zh-CN"]);
    for (const [locale, html] of Object.entries(bundle.pages)) {
      expect(html.match(/<!doctype html>/gi)).toHaveLength(1);
      expect(html).toContain(`lang="${locale}"`);
      expect(html).toContain('data-document-renderer="astro"');
      expect(html).toContain('data-fc-renderer="astro"');
      expect(html).toContain('data-fc-renderer="nunjucks"');
      expect(html).toContain("Astro &lt;counter&gt;");
      expect(html).not.toContain('src="/assets/');
      expect(html).not.toContain('href="/themes/');
      for (const url of Object.keys(bundle.assets)) expect(html).toContain(url);
    }
    const themeUrl = Object.keys(bundle.assets).find((url) => url.endsWith("/theme.css"))!;
    const theme = JSON.parse((await artifacts.get("alpha", bundle.assets[themeUrl]!))!);
    expect(theme.content).toBe(":root{--brand-color:#123456}");
    expect(await service.prepare(snapshot)).toEqual(snapshot.rendering);
    expect(content.size).toBe(5);
  });

  test("Nunjucks can own the archived document while Astro owns a cell", async () => {
    const { artifacts } = storage();
    const service = createRendering({ artifacts, runtimeDigest: runtimeA, assets });
    const snapshot = await fixture("nunjucks");
    snapshot.rendering = await service.prepare(snapshot);
    const bundle = await service.read(snapshot);
    expect(bundle.pages.en).toContain('data-document-renderer="nunjucks"');
    expect(bundle.pages.en).toContain('data-fc-renderer="astro"');
    expect(bundle.pages.en!.match(/<html(?:\s|>)/gi)).toHaveLength(1);
  });

  test("a changed runtime and asset catalog read the original publication byte for byte", async () => {
    const { artifacts } = storage();
    const serviceA = createRendering({ artifacts, runtimeDigest: runtimeA, assets });
    const snapshot = await fixture();
    snapshot.rendering = await serviceA.prepare(snapshot);
    const original = await serviceA.read(snapshot);
    const changedAssets = { ...assets, "style.css": { contentType: "text/css; charset=utf-8", content: ".counter-value{color:#abcdef}" }, "composer.js": { contentType: "text/javascript; charset=utf-8", content: "throw new Error('changed runtime');" } };
    const serviceB = createRendering({ artifacts, runtimeDigest: runtimeB, assets: changedAssets });
    const futureRenderer = spyOn(await import("@zako.tv/astro"), "renderPage").mockRejectedValue(new Error("The replacement renderer cannot render this old snapshot"));
    try {
      expect(await serviceB.read(snapshot)).toEqual(original);
      await serviceB.verify(snapshot);
      expect(futureRenderer).not.toHaveBeenCalled();
    } finally { futureRenderer.mockRestore(); }
    const nextAttestation = await serviceB.prepare(snapshot);
    expect(nextAttestation.bundleDigest).not.toBe(snapshot.rendering.bundleDigest);
    expect(nextAttestation.runtimeDigest).toBe(runtimeB);
    expect(await serviceB.read(snapshot)).toEqual(original);
  });

  test("fails closed when archived HTML or an archived browser asset changes", async () => {
    const { artifacts, content } = storage();
    const service = createRendering({ artifacts, runtimeDigest: runtimeA, assets });
    const snapshot = await fixture();
    snapshot.rendering = await service.prepare(snapshot);
    const key = `alpha/${snapshot.rendering.bundleDigest}`;
    const original = content.get(key)!;
    const changed = JSON.parse(original) as RenderingBundle;
    changed.pages.en += "tampered";
    content.set(key, canonicalJson(changed));
    await expect(service.verify(snapshot)).rejects.toMatchObject({ code: "INTEGRITY_ERROR" });
    content.set(key, original);
    const bundle = JSON.parse(original) as RenderingBundle;
    const composerUrl = Object.keys(bundle.assets).find((url) => url.endsWith("/composer.js"))!;
    content.set(`alpha/${bundle.assets[composerUrl]}`, "tampered");
    await expect(service.verify(snapshot)).rejects.toMatchObject({ code: "INTEGRITY_ERROR" });
  });

  test("rejects missing archives and attestation bindings without rerendering", async () => {
    const { artifacts, content } = storage();
    const service = createRendering({ artifacts, runtimeDigest: runtimeA, assets });
    const snapshot = await fixture();
    await expect(service.verify(snapshot)).rejects.toMatchObject({ code: "RENDERING_REQUIRED" });
    snapshot.rendering = await service.prepare(snapshot);
    await expect(service.verify({ ...snapshot, rendering: { ...snapshot.rendering, runtimeDigest: runtimeB } })).rejects.toMatchObject({ code: "INTEGRITY_ERROR" });
    const bundle = await service.read(snapshot);
    content.delete(`alpha/${Object.values(bundle.assets)[0]}`);
    await expect(service.verify(snapshot)).rejects.toMatchObject({ code: "INTEGRITY_ERROR" });
  });

  test("rejects cross-tenant page and digest mismatches before archiving", async () => {
    const { artifacts, content } = storage();
    const service = createRendering({ artifacts, runtimeDigest: runtimeA, assets });
    const snapshot = await fixture();
    snapshot.pages.en!.tenant.id = "beta";
    snapshot.digest = await snapshotDigest(snapshot);
    for (const page of Object.values(snapshot.pages)) page.releaseDigest = snapshot.digest;
    await expect(service.prepare(snapshot)).rejects.toMatchObject({ code: "INTEGRITY_ERROR" });
    expect(content.size).toBe(0);
    const changed = await fixture();
    changed.pages.en!.title = "Unsealed title";
    await expect(service.prepare(changed)).rejects.toMatchObject({ code: "INTEGRITY_ERROR" });
    expect(content.size).toBe(0);
  });
});
