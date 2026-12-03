import type { PageModel } from "@zako.tv/frontend-protocol";
import { experimental_AstroContainer } from "astro/container";
import Cell from "./cell.generated.mjs";
import Page from "./page.generated.mjs";

export interface AssetUrls { composer: string; style: string; favicon: string; theme: string }

export async function renderCell(
  cell: PageModel["cells"][number],
  locale: PageModel["locale"] = "en",
): Promise<string> {
  const container = await experimental_AstroContainer.create();
  return container.renderToString(Cell, { props: { cell, locale } });
}

export async function renderPage(model: PageModel, fragments?: readonly string[], assets?: AssetUrls): Promise<string> {
  if (fragments && fragments.length !== model.cells.length) {
    throw new Error("Rendered cell count must match the page model");
  }
  const container = await experimental_AstroContainer.create();
  return container.renderToString(Page, { props: { model, fragments, assets }, partial: false });
}
