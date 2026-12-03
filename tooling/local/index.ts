import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { wranglerEnvironment } from "../../deploy/local/auth.ts";

const root = resolve(import.meta.dir, "../..");
process.chdir(root);
process.umask(0o077);
async function command(arguments_: string[]) {
  const child = Bun.spawn(arguments_, { cwd: root, stdout: "inherit", stderr: "inherit", env: { ...process.env, WRANGLER_LOG_PATH: resolve(root, "deploy/local/.local/wrangler.log") } });
  const code = await child.exited;
  if (code !== 0) throw new Error(`${arguments_.slice(0, 4).join(" ")} failed (${code})`);
}
await mkdir("deploy/local/.local", { recursive: true, mode: 0o700 });
const secretsPath = "deploy/local/.local/secrets.json";
let secrets: Record<string, string>;
try { secrets = JSON.parse(await readFile(secretsPath, "utf8")); }
catch {
  secrets = { SESSION_SECRET: randomBytes(48).toString("base64url"), BOOTSTRAP_SECRET: randomBytes(48).toString("base64url") };
  await writeFile(secretsPath, `${JSON.stringify(secrets)}\n`, { mode: 0o600 });
}
await chmod(secretsPath, 0o600);
await writeFile("deploy/local/.local/.dev.vars", Object.entries(secrets).map(([name, value]) => `${name}=${JSON.stringify(value)}`).join("\n") + "\n", { mode: 0o600 });
await command(["bun", "tooling/build/index.ts"]);
await command(["bun", "deploy/local/generate.ts", "--types"]);
const wrangler = ["node", "node_modules/wrangler/bin/wrangler.js"];
const config = "deploy/local/.local/wrangler.local.jsonc";
const persistence = resolve(root, "deploy/local/.local/runtime");
await command([...wrangler, "d1", "migrations", "apply", "pub-enterprise-db", "--local", "--config", config, "--persist-to", persistence]);
if (!process.argv.includes("--prepare")) {
  const environment = await wranglerEnvironment();
  const child = Bun.spawn([...wrangler, "dev", "--config", config, "--persist-to", persistence, "--ip", "127.0.0.1", "--port", process.env.PORT ?? "8787"], { cwd: root, stdout: "inherit", stderr: "inherit", env: { ...environment, WRANGLER_LOG_PATH: resolve(root, "deploy/local/.local/wrangler.log") } });
  process.exit(await child.exited);
}
