import { chmodSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deployment } from "./config.ts";

const [command, ...arguments_] = process.argv.slice(2);
if (command !== "plan" && command !== "deploy") throw new Error("Usage: bun deploy/enterprise/run.ts <plan|deploy> [--secrets-file path]");
if (arguments_.length !== 0 && (arguments_.length !== 2 || arguments_[0] !== "--secrets-file")) throw new Error("Expected --secrets-file followed by a private JSON file path");

const environment = { ...process.env };
const secretNames = Object.keys(deployment.spec.secrets);
if (arguments_[1]) {
  let secrets: unknown;
  try {
    secrets = JSON.parse(readFileSync(arguments_[1], "utf8"));
  } catch {
    throw new Error("Cannot read a valid JSON secrets file");
  }
  if (!secrets || typeof secrets !== "object" || Array.isArray(secrets)) throw new Error("Secrets file must contain an object");
  for (const [name, value] of Object.entries(secrets)) {
    if (!secretNames.includes(name) || typeof value !== "string") throw new Error("Secrets file contains an unsupported entry");
    environment[name] = value;
  }
}
if (command === "deploy") {
  for (const name of secretNames) {
    if (Buffer.byteLength(environment[name] ?? "", "utf8") < 32) throw new Error(`${name} must contain at least 32 bytes before deployment`);
  }
  if (environment.SESSION_SECRET === environment.BOOTSTRAP_SECRET) throw new Error("Session and bootstrap secrets must differ");
  const workerPath = fileURLToPath(new URL(`../../${deployment.spec.infrastructure.workerEntry}`, import.meta.url));
  const assetsPath = fileURLToPath(new URL(`../../${deployment.spec.infrastructure.assetsDirectory}`, import.meta.url));
  if (!existsSync(workerPath) || !statSync(workerPath).isFile() || statSync(workerPath).size === 0 || !existsSync(assetsPath) || !statSync(assetsPath).isDirectory()) {
    throw new Error("Build the enterprise Worker and assets before deployment");
  }
}

process.umask(0o077);
const repository = fileURLToPath(new URL("../../", import.meta.url));
const stateDirectory = fileURLToPath(new URL("../../.alchemy", import.meta.url));
mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
chmodSync(stateDirectory, 0o700);
const result = spawnSync("node", [
  fileURLToPath(new URL("../../node_modules/alchemy/bin/cli.js", import.meta.url)),
  command,
  "--config", "deploy/enterprise/alchemy.run.ts",
  "--stage", deployment.spec.infrastructure.stage,
  "--env-file", "/dev/null",
  "--no-input",
  ...(command === "deploy" ? ["--yes"] : []),
], { cwd: repository, env: environment, stdio: "inherit" });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
