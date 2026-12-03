import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { deployment, distribution } from "../enterprise/config.ts";

const remote = process.argv.includes("--remote");
const generateTypes = process.argv.includes("--types");
if (process.argv.slice(2).some((argument) => !["--remote", "--types"].includes(argument))) throw new Error("Usage: bun deploy/local/generate.ts [--remote] [--types]");
const infrastructure = deployment.spec.infrastructure;
const outputDirectory = fileURLToPath(new URL(".local/", import.meta.url));
const repository = fileURLToPath(new URL("../../", import.meta.url));
const relativePath = (path: string) => relative(outputDirectory, `${repository}${path}`).replaceAll("\\", "/");
let databaseId: string | undefined;
if (remote) {
  const outputs = JSON.parse(readFileSync(`${repository}.alchemy/state/${deployment.metadata.name}/${infrastructure.stage}/__stack_output__.json`, "utf8"));
  if (outputs.workerName !== infrastructure.workerName || outputs.databaseName !== infrastructure.databaseName || outputs.artifactBucketName !== infrastructure.artifactBucketName || !/^[0-9a-f-]{36}$/i.test(outputs.databaseId ?? "")) {
    throw new Error("Alchemy outputs do not match this deployment; run the stack successfully before generating remote bindings");
  }
  databaseId = outputs.databaseId;
}

const configuration = {
  $schema: relativePath("node_modules/wrangler/config-schema.json"),
  name: remote ? infrastructure.workerName : `${infrastructure.workerName}-local`,
  main: relativePath(infrastructure.workerEntry),
  no_bundle: true,
  compatibility_date: infrastructure.compatibilityDate,
  compatibility_flags: infrastructure.compatibilityFlags,
  workers_dev: remote && infrastructure.workersDev,
  preview_urls: false,
  ...(remote ? { routes: infrastructure.routes.map(route => ({ pattern: route.pattern, zone_name: route.zoneName })) } : {}),
  assets: { directory: relativePath(infrastructure.assetsDirectory), binding: "ASSETS", run_worker_first: true },
  d1_databases: [{ binding: "DB", database_name: infrastructure.databaseName, ...(databaseId ? { database_id: databaseId } : {}), migrations_dir: relativePath("deploy/enterprise"), migrations_pattern: `${relativePath("deploy/enterprise")}/*.sql`, remote: false }],
  r2_buckets: [{ binding: "ARTIFACTS", bucket_name: infrastructure.artifactBucketName, remote: false }],
  ai: { binding: "AI", remote: true },
  send_email: [{ name: "EMAIL", allowed_sender_addresses: [distribution.identity.sender] }],
  vars: { DISTRIBUTION: JSON.stringify(distribution) },
  secrets: { required: Object.keys(deployment.spec.secrets) },
  observability: {
    enabled: true,
    head_sampling_rate: infrastructure.observability.samplingRate,
    logs: { enabled: infrastructure.observability.logs, invocation_logs: true },
    traces: { enabled: infrastructure.observability.traces, head_sampling_rate: infrastructure.observability.samplingRate },
  },
};

mkdirSync(outputDirectory, { recursive: true });
const mode = remote ? "remote" : "local";
const sourceDigest = createHash("sha256").update(JSON.stringify(deployment)).digest("hex");
const outputPath = `${outputDirectory}wrangler.${mode}.jsonc`;
writeFileSync(outputPath, `// Generated from deploy/enterprise/distribution.json; do not edit.\n// Source SHA-256: ${sourceDigest}\n${JSON.stringify(configuration, null, 2)}\n`);
console.log(outputPath);
if (generateTypes) {
  const result = spawnSync("node", [`${repository}node_modules/wrangler/bin/wrangler.js`, "types", `${outputDirectory}worker-bindings.d.ts`, "--config", outputPath, "--env-interface", "EnterpriseBindings", "--include-runtime", "false", "--strict-vars", "false"], {
    cwd: repository,
    env: { ...process.env, WRANGLER_LOG_PATH: `${outputDirectory}wrangler.log` },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
