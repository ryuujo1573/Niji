import type { PageModel } from "@zako.tv/frontend-protocol";
import nunjucks from "nunjucks/browser/nunjucks-slim.js";
import cellTemplate from "./cell.generated.mjs";
import pageTemplate from "./page.generated.mjs";

export interface AssetUrls { composer: string; style: string; favicon: string; theme: string }

const environment = new nunjucks.Environment(new nunjucks.PrecompiledLoader({
  cell: cellTemplate,
  page: pageTemplate,
}), { autoescape: true, throwOnUndefined: true });

const translations = {
  en: { skip: "Skip to content", workspace: "Your workspace", footer: "Built around your business", increment: "Add one", count: "Current count", open: "Explore workspace" },
  "zh-CN": { skip: "跳到主要内容", workspace: "你的工作空间", footer: "围绕你的业务构建", increment: "加一", count: "当前计数", open: "探索工作空间" },
  ja: { skip: "本文へスキップ", workspace: "あなたのワークスペース", footer: "ビジネスに合わせた体験", increment: "1 を追加", count: "現在のカウント", open: "ワークスペースを見る" },
};

export async function renderCell(
  cell: PageModel["cells"][number],
  locale: PageModel["locale"] = "en",
): Promise<string> {
  return environment.render("cell", {
    cell,
    locale,
    labels: translations[locale],
    initialValue: Number.isFinite(cell.initialValue) ? cell.initialValue : 0,
  });
}

export async function renderPage(model: PageModel, fragments?: readonly string[], assets?: AssetUrls): Promise<string> {
  if (fragments && fragments.length !== model.cells.length) {
    throw new Error("Rendered cell count must match the page model");
  }
  const cells = fragments ?? await Promise.all(model.cells.map((cell) => renderCell(cell, model.locale)));
  return environment.render("page", {
    model,
    labels: translations[model.locale],
    assets: assets ?? { composer: "/assets/composer.js", style: "/assets/style.css", favicon: "/assets/favicon.svg", theme: `/themes/${encodeURIComponent(model.tenant.id)}.css` },
    fragments: cells,
  });
}
