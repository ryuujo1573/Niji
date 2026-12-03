import { beforeAll, describe, expect, test } from "bun:test";
import type { PageModel } from "@zako.tv/frontend-protocol";
import { buildRenderer } from "./build";

let renderer: typeof import("./index");

const model: PageModel = {
  title: "Welcome",
  description: "A workspace for your team",
  locale: "zh-CN",
  tenant: { id: "studio", name: "Studio", brandColor: "#123456" },
  releaseDigest: "release-a",
  cells: [{ instanceId: "counter", kind: "counter", title: "Progress", body: "Your progress", initialValue: 0 }],
};

beforeAll(async () => {
  await buildRenderer();
  renderer = await import("./index");
});

describe("native Nunjucks rendering", () => {
  test("precompiled templates render a document and localized interactive markup", async () => {
    const html = await renderer.renderPage(model);
    expect(html.match(/<!doctype html>/gi)).toHaveLength(1);
    expect(html).toContain('lang="zh-CN"');
    expect(html).toContain('data-document-renderer="nunjucks"');
    expect(html).toContain('data-fc-renderer="nunjucks"');
    expect(html).toContain('data-fc-initial="0"');
    expect(html).toContain('aria-label="当前计数"');
    expect(html).toContain('跳到主要内容');
    expect(html).toContain('/assets/composer.js');
  });

  test("untrusted values stay text even when they contain template syntax or markup", async () => {
    const html = await renderer.renderPage({
      ...model,
      title: '<script>alert(1)</script>',
      cells: [{ ...model.cells[0]!, body: '{{ 7 * 7 }}<img src=x onerror="alert(1)">' }],
    });
    expect(html).not.toContain('<script>alert(1)');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('{{ 7 * 7 }}');
    expect(html).toContain('&lt;img');
  });

  test("zero and missing initial values render as zero", async () => {
    const html = await renderer.renderCell({ ...model.cells[0]!, initialValue: undefined });
    expect(html).toContain('data-fc-initial="0"');
  });

  test("rejects an incomplete fragment composition", async () => {
    await expect(renderer.renderPage(model, [])).rejects.toThrow('Rendered cell count');
  });
});
