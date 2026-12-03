import { transform } from "@astrojs/compiler-rs";
import { readFile, writeFile } from "node:fs/promises";

const transpiler = new Bun.Transpiler({ loader: "ts", target: "browser" });

export async function buildRenderer(): Promise<void> {
  for (const name of ["cell", "page"]) {
    const source = new URL(`./${name}.astro`, import.meta.url);
    const result = transform(await readFile(source, "utf8"), {
      filename: `services/renderers/astro/${name}.astro`,
      normalizedFilename: `${name}.astro`,
      internalURL: "astro/compiler-runtime",
      resultScopedSlot: true,
      compact: true,
      resolvePath: (specifier) => specifier.replace(/\.astro$/, ".generated.mjs"),
    });
    const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
    if (errors.length) throw new Error(errors.map((error) => error.text).join("\n"));
    if (result.css.length || result.scripts.length) {
      throw new Error("Renderer assets must use the host's explicit asset contract");
    }
    await writeFile(
      new URL(`./${name}.generated.mjs`, import.meta.url),
      transpiler.transformSync(result.code.replace(/from (["'])(\.\/[^"']+)\.astro\1/g, "from $1$2.generated.mjs$1")),
    );
  }
}

if (import.meta.main) await buildRenderer();
