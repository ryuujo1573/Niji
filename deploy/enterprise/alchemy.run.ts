import { fileURLToPath } from "node:url";
import * as Alchemy from "alchemy";
import * as Cloudflare from "alchemy/Cloudflare";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { deployment, distribution } from "./config.ts";

const infrastructure = deployment.spec.infrastructure;
const repositoryPath = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

export default Alchemy.Stack(
  deployment.metadata.name,
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    if (stage !== infrastructure.stage) throw new Error(`Use --stage ${infrastructure.stage} for this deployment`);

    const sessionSecret = yield* Config.Redacted(deployment.spec.secrets.SESSION_SECRET.key).pipe(Config.option);
    const bootstrapSecret = yield* Config.Redacted(deployment.spec.secrets.BOOTSTRAP_SECRET.key).pipe(Config.option);
    const database = yield* Cloudflare.D1.Database("database", {
      name: infrastructure.databaseName,
      migrations: fileURLToPath(new URL(".", import.meta.url)),
    });
    const artifacts = yield* Cloudflare.R2.Bucket("artifacts", {
      name: infrastructure.artifactBucketName,
      publicAccess: false,
      forceDestroy: false,
      locks: [{ id: "immutable-releases", enabled: true, condition: { type: "Age", maxAgeSeconds: infrastructure.artifactRetentionDays * 86400 } }],
    });
    const email = yield* Cloudflare.Email.SendEmail("EMAIL", { allowedSenderAddresses: [distribution.identity.sender] });
    const worker = yield* Cloudflare.Worker("application", {
      name: infrastructure.workerName,
      main: repositoryPath(infrastructure.workerEntry),
      bundle: false,
      compatibility: { date: infrastructure.compatibilityDate, flags: infrastructure.compatibilityFlags },
      workersDev: { enabled: infrastructure.workersDev, previewsEnabled: false },
      routes: infrastructure.routes,
      env: {
        DB: database,
        ARTIFACTS: artifacts,
        AI: Cloudflare.Workers.AI(),
        EMAIL: email,
        DISTRIBUTION: JSON.stringify(distribution),
        ...(Option.isSome(sessionSecret) ? { SESSION_SECRET: sessionSecret.value } : {}),
        ...(Option.isSome(bootstrapSecret) ? { BOOTSTRAP_SECRET: bootstrapSecret.value } : {}),
      },
      assets: { directory: repositoryPath(infrastructure.assetsDirectory), runWorkerFirst: true },
      observability: {
        enabled: true,
        headSamplingRate: infrastructure.observability.samplingRate,
        logs: { enabled: infrastructure.observability.logs, invocationLogs: true },
        traces: { enabled: infrastructure.observability.traces, headSamplingRate: infrastructure.observability.samplingRate },
      },
    });
    return {
      url: worker.url,
      workerName: worker.workerName,
      routes: worker.routes,
      databaseId: database.databaseId,
      databaseName: database.databaseName,
      artifactBucketName: artifacts.bucketName,
      distributionVersion: distribution.version,
    };
  }),
);
