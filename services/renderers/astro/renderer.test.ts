import { beforeAll, describe, expect, test } from "bun:test";
import type { PageModel } from "@zako.tv/frontend-protocol";
import { buildRenderer } from "./build";
import { buildRenderer as buildNunjucks } from "../nunjucks/build";

let astro: typeof import("./index");
let nunjucks: typeof import("../nunjucks/index");

const model: PageModel = {
  title: "A workspace for everyone",
  description: "One composed experience",
  locale: "en",
  tenant: { id: "north", name: "North studio", brandColor: "#345678" },
  releaseDigest: "release-a",
  cells: [
    { instanceId: "hero", kind: "hero", title: "Make something", body: "A welcoming place" },
    { instanceId: "counter", kind: "counter", title: "Shared progress", body: "Every step counts", initialValue: 4 },
    { instanceId: "notice", kind: "notice", title: "Update", body: "You are all set" },
  ],
};

beforeAll(async () => {
  await Promise.all([buildRenderer(), buildNunjucks()]);
  [astro, nunjucks] = await Promise.all([import("./index"), import("../nunjucks/index")]);
});

describe("native Astro rendering", () => {
  test("renders a complete document with native cell mounts and accessible controls", async () => {
    const html = await astro.renderPage(model);
    expect(html.match(/<!doctype html>/gi)).toHaveLength(1);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<main id="main-content" tabindex="-1">');
    expect(html).toContain('data-document-renderer="astro"');
    expect(html.match(/data-fc-renderer="astro"/g)).toHaveLength(3);
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('data-fc-increment');
    expect(html).toContain('/assets/composer.js');
    expect(html).toContain('/assets/style.css');
  });

  test("escapes tenant and content values without admitting CSS from brand configuration", async () => {
    const html = await astro.renderPage({
      ...model,
      title: '<script>alert("title")</script>',
      tenant: { ...model.tenant, name: '<img src=x onerror="alert(1)">', brandColor: "red; background:url(https://invalid.test)" },
      cells: [{ ...model.cells[0]!, body: '<img src=x onerror="alert(2)">' }],
    });
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('background:url');
    expect(html).not.toContain('style=');
    expect(html).toContain('href="/themes/north.css"');
  });

  test("owns one document while Nunjucks owns a selected cell", async () => {
    const localized = { ...model, locale: "ja" as const };
    const fragments = await Promise.all(localized.cells.map((cell) =>
      cell.kind === "notice" ? nunjucks.renderCell(cell, localized.locale) : astro.renderCell(cell, localized.locale),
    ));
    const html = await astro.renderPage(localized, fragments);
    expect(html.match(/<!doctype html>/gi)).toHaveLength(1);
    expect(html.match(/data-fc-renderer="astro"/g)).toHaveLength(2);
    expect(html.match(/data-fc-renderer="nunjucks"/g)).toHaveLength(1);
    expect(html).toContain('lang="ja"');
    expect(html).toContain('本文へスキップ');
    expect(html).not.toContain('&lt;section');
  });

  test("does not leak tenant or locale across concurrent renders", async () => {
    const other = { ...model, locale: "zh-CN" as const, tenant: { ...model.tenant, id: "south", name: "South studio" } };
    const [north, south] = await Promise.all([astro.renderPage(model), astro.renderPage(other)]);
    expect(north).toContain('data-tenant="north"');
    expect(north).not.toContain('South studio');
    expect(south).toContain('data-tenant="south"');
    expect(south).toContain('跳到主要内容');
    expect(south).not.toContain('North studio');
  });

  test("rejects a fragment list that cannot represent the requested composition", async () => {
    await expect(astro.renderPage(model, [])).rejects.toThrow('Rendered cell count');
  });
});
