import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProfileStore, ProfileStoreLive } from "alchemy/Auth";
import * as Effect from "effect/Effect";

export async function wranglerEnvironment(): Promise<NodeJS.ProcessEnv> {
  const environment = { ...process.env };
  if (environment.CLOUDFLARE_API_TOKEN || (environment.CLOUDFLARE_API_KEY && environment.CLOUDFLARE_EMAIL)) return environment;
  const readProfile = Effect.gen(function* () {
    const profiles = yield* ProfileStore;
    const selected = yield* profiles.current;
    return (yield* profiles.getProfile(selected.name))?.providers.Cloudflare;
  }).pipe(Effect.provide(ProfileStoreLive), Effect.provide(NodeServices.layer));
  let credentials;
  try { credentials = await Effect.runPromise(readProfile); }
  catch { throw new Error("Could not read the selected Alchemy profile for local Workers AI; run alchemy profile show to inspect its status"); }
  if (!credentials || typeof credentials.accountId !== "string" || !/^[a-f0-9]{32}$/i.test(credentials.accountId)) {
    throw new Error("The selected Alchemy profile has no valid Cloudflare account");
  }
  environment.CLOUDFLARE_ACCOUNT_ID = credentials.accountId;
  if (credentials.method === "oauth") {
    if (typeof credentials.expires !== "number" || credentials.expires <= Date.now() + 60_000) {
      throw new Error("The Alchemy Cloudflare OAuth token needs refresh; run alchemy profile refresh --provider Cloudflare, then restart local development");
    }
    if (typeof credentials.access !== "string" || !credentials.access) throw new Error("The Alchemy Cloudflare OAuth token is unavailable");
    environment.CLOUDFLARE_API_TOKEN = credentials.access;
  } else if (credentials.method === "stored" && credentials.credentialType === "apiToken" && typeof credentials.apiToken === "string" && credentials.apiToken) {
    environment.CLOUDFLARE_API_TOKEN = credentials.apiToken;
  } else if (credentials.method === "stored" && credentials.credentialType === "apiKey" && typeof credentials.apiKey === "string" && typeof credentials.email === "string" && credentials.apiKey && credentials.email) {
    environment.CLOUDFLARE_API_KEY = credentials.apiKey;
    environment.CLOUDFLARE_EMAIL = credentials.email;
  } else {
    throw new Error("The selected Alchemy profile has no supported Cloudflare credential");
  }
  return environment;
}
