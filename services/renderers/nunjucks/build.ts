import { readFile, writeFile } from "node:fs/promises";
import nunjucks from "nunjucks";

export async function buildRenderer(): Promise<void> {
  for (const name of ["cell", "page"]) {
    const source = await readFile(new URL(`./${name}.njk`, import.meta.url), "utf8");
    const compiled = nunjucks.precompileString(source, {
      name,
      wrapper: (templates) => {
        const entries = templates as unknown as { name: string; template: string }[];
        return `export default (() => {\n${entries[0]!.template}\n})();`;
      },
    });
    await writeFile(new URL(`./${name}.generated.mjs`, import.meta.url), compiled);
  }
}

if (import.meta.main) await buildRenderer();
