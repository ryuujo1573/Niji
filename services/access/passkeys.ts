import type { D1Database } from "@cloudflare/workers-types";
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse, type RegistrationResponseJSON, type AuthenticationResponseJSON } from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { DomainError, type RegistrationPolicy } from "@zako.tv/identity-protocol";
import { createAudit, object, text } from "@zako.tv/security";
import type { SessionUser, TraceContext } from "./index.ts";
import { encoder, hash, identityStorage, random, signature } from "./internal.ts";
import { registrationOrigin } from "./enrollment.ts";

interface Challenge { id: string; challenge: string; purpose: string; user_id: string | null; binding_hash: string; origin: string; rp_id: string; name: string | null; expires_at: string }
interface Passkey { id: string; user_id: string; public_key: string; counter: number; transports: string; device_type: string; backed_up: number; name: string; created_at: string; last_used_at: string | null }
const encode = (value: Uint8Array) => btoa(String.fromCharCode(...value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const decode = (value: string) => Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), character => character.charCodeAt(0));
const invalid = () => new DomainError("PASSKEY_INVALID", "The passkey could not be verified. Start sign-in again.", 401);
export function createPasskeys(db: D1Database, secret: string, policy: RegistrationPolicy) {
  const identity = identityStorage(db, secret);
  const networkLimit = async (request: Request) => {
    const network = request.headers.get("cf-connecting-ip");
    if (network) await identity.consumeAttempt(`passkey-network:${await signature(network, secret)}`, 40);
  };
  const freshSession = async (request: Request, user: SessionUser | null) => {
    const id = await identity.sessionId(request);
    const session = id && user ? await db.prepare("SELECT created_at FROM sessions WHERE id=? AND user_id=? AND expires_at>?").bind(id, user.id, new Date().toISOString()).first<{ created_at: string }>() : null;
    if (!session) throw new DomainError("UNAUTHORIZED", "Sign in to manage your passkeys", 401);
    if (Date.now() - Date.parse(session.created_at) > 10 * 60_000) throw new DomainError("RECENT_LOGIN_REQUIRED", "Sign in again before changing passkeys", 403);
    return id!;
  };
  const save = async (challenge: string, purpose: string, binding: string, origin: string, userId: string | null, name: string | null = null) => {
    const id = crypto.randomUUID(), now = new Date().toISOString();
    await db.batch([
      db.prepare("DELETE FROM passkey_challenges WHERE expires_at<=?").bind(now),
      db.prepare("INSERT INTO passkey_challenges(id,challenge,purpose,user_id,binding_hash,origin,rp_id,name,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(id, challenge, purpose, userId, await hash(binding), origin, new URL(origin).hostname, name, now, new Date(Date.now() + policy.challengeTtlSeconds * 1000).toISOString()),
    ]);
    return id;
  };
  const take = async (request: Request, input: unknown, purpose: string, binding: string, userId: string | null) => {
    object(input, ["requestId", "response"], "Passkey response");
    text(input.requestId, "Request ID", 64);
    const origin = registrationOrigin(request, policy);
    const challenge = await db.prepare("DELETE FROM passkey_challenges WHERE id=? AND purpose=? AND binding_hash=? AND origin=? AND expires_at>? AND user_id IS ? RETURNING *").bind(input.requestId, purpose, await hash(binding), origin, new Date().toISOString(), userId).first<Challenge>();
    if (!challenge) throw invalid();
    if (!input.response || typeof input.response !== "object" || Array.isArray(input.response) || typeof (input.response as { id?: unknown }).id !== "string") throw invalid();
    return { challenge, response: input.response };
  };
  return {
    async list(user: SessionUser | null) {
      if (!user) throw new DomainError("UNAUTHORIZED", "Sign in to inspect your passkeys", 401);
      const rows = (await db.prepare("SELECT id,name,created_at,last_used_at,device_type,backed_up FROM passkeys WHERE user_id=? AND revoked_at IS NULL ORDER BY created_at").bind(user.id).all<Pick<Passkey, "id" | "name" | "created_at" | "last_used_at" | "device_type" | "backed_up">>()).results;
      const account = await db.prepare("SELECT password_hash,email_verified_at FROM users WHERE id=?").bind(user.id).first<{ password_hash: string; email_verified_at: string | null }>();
      return { passkeys: rows.map(row => ({ id: row.id, name: row.name, createdAt: row.created_at, lastUsedAt: row.last_used_at, deviceType: row.device_type, backedUp: !!row.backed_up })), hasPassword: !!account && account.password_hash !== "!", emailVerifiedAt: account?.email_verified_at ?? null };
    },
    async registrationOptions(request: Request, user: SessionUser | null, input: unknown) {
      const binding = await freshSession(request, user);
      object(input, ["name"], "Passkey"); text(input.name, "Passkey name", 80);
      await identity.consumeAttempt(`passkey-register:${user!.id}`, 10);
      const origin = registrationOrigin(request, policy);
      const rows = (await db.prepare("SELECT id,transports FROM passkeys WHERE user_id=? AND revoked_at IS NULL").bind(user!.id).all<Pick<Passkey, "id" | "transports">>()).results;
      if (rows.length >= 10) throw new DomainError("PASSKEY_LIMIT", "Remove an unused passkey before adding another", 409);
      const optionsJSON = await generateRegistrationOptions({ rpName: policy.rpName, rpID: new URL(origin).hostname, userID: encoder.encode(user!.id), userName: user!.email, userDisplayName: user!.displayName, attestationType: "none", timeout: policy.challengeTtlSeconds * 1000, authenticatorSelection: { residentKey: "required", userVerification: "required" }, supportedAlgorithmIDs: [-7, -257], excludeCredentials: rows.map(row => ({ id: row.id, transports: JSON.parse(row.transports) })) });
      return { requestId: await save(optionsJSON.challenge, "registration", binding, origin, user!.id, input.name.trim()), optionsJSON };
    },
    async register(request: Request, user: SessionUser | null, input: unknown, trace: TraceContext) {
      const binding = await freshSession(request, user);
      const { challenge, response } = await take(request, input, "registration", binding, user!.id);
      let verification;
      try {
        const client = decodeClientDataJSON((response as RegistrationResponseJSON).response.clientDataJSON);
        if (client.crossOrigin || client.topOrigin) throw invalid();
        verification = await verifyRegistrationResponse({ response: response as RegistrationResponseJSON, expectedChallenge: challenge.challenge, expectedOrigin: challenge.origin, expectedRPID: challenge.rp_id, requireUserPresence: true, requireUserVerification: true, supportedAlgorithmIDs: [-7, -257] });
        if (!verification.verified || !verification.registrationInfo.userVerified) throw invalid();
      } catch {
        await identity.auditStatement(createAudit(identity.auditContext(user!.id, "human", "_system", trace), "passkey.register", user!.id, "denied")).run();
        throw invalid();
      }
      const info = verification.registrationInfo, credential = info.credential, now = new Date().toISOString();
      const result = await db.batch([
        db.prepare("INSERT INTO passkeys(id,user_id,public_key,counter,transports,device_type,backed_up,name,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM passkeys WHERE user_id=? AND revoked_at IS NULL)<10").bind(credential.id, user!.id, encode(credential.publicKey), credential.counter, JSON.stringify(credential.transports ?? []), info.credentialDeviceType, info.credentialBackedUp ? 1 : 0, challenge.name, now, user!.id),
        identity.auditStatement(createAudit(identity.auditContext(user!.id, "human", "_system", trace), "passkey.register", user!.id, "allowed", { name: challenge.name, deviceType: info.credentialDeviceType }), "EXISTS(SELECT 1 FROM passkeys WHERE id=? AND user_id=? AND created_at=?)", [credential.id, user!.id, now]),
      ]);
      if (!result[0].meta.changes) throw new DomainError("PASSKEY_LIMIT", "Remove an unused passkey before adding another", 409);
      return { registered: true, id: credential.id, name: challenge.name };
    },
    async authenticationOptions(request: Request) {
      await networkLimit(request);
      const origin = registrationOrigin(request, policy), binding = random();
      const optionsJSON = await generateAuthenticationOptions({ rpID: new URL(origin).hostname, timeout: policy.challengeTtlSeconds * 1000, userVerification: "required" });
      return { requestId: await save(optionsJSON.challenge, "authentication", binding, origin, null), optionsJSON, binding };
    },
    async authenticate(request: Request, input: unknown, trace: TraceContext) {
      await networkLimit(request);
      const binding = /(?:^|;\s*)pub_webauthn=([a-f0-9]{64})(?:;|$)/.exec(request.headers.get("cookie") ?? "")?.[1];
      if (!binding) throw invalid();
      const { challenge, response } = await take(request, input, "authentication", binding, null);
      const assertion = response as AuthenticationResponseJSON;
      const credential = await db.prepare("SELECT * FROM passkeys WHERE id=? AND revoked_at IS NULL").bind(assertion.id).first<Passkey>();
      const user = credential ? await db.prepare("SELECT id,email,display_name FROM users WHERE id=?").bind(credential.user_id).first<{ id: string; email: string; display_name: string }>() : null;
      let verification;
      try {
        if (!credential || !user || !assertion.response?.userHandle || assertion.response.userHandle !== encode(encoder.encode(user.id))) throw invalid();
        const client = decodeClientDataJSON(assertion.response.clientDataJSON);
        if (client.crossOrigin || client.topOrigin) throw invalid();
        verification = await verifyAuthenticationResponse({ response: assertion, expectedChallenge: challenge.challenge, expectedOrigin: challenge.origin, expectedRPID: challenge.rp_id, credential: { id: credential.id, publicKey: decode(credential.public_key), counter: credential.counter, transports: JSON.parse(credential.transports) }, requireUserVerification: true });
        if (!verification.verified || !verification.authenticationInfo.userVerified) throw invalid();
      } catch {
        await identity.auditStatement(createAudit(identity.auditContext(user?.id ?? "anonymous", "human", "_system", trace), "identity.login", user?.id ?? "passkey", "denied", { method: "passkey" })).run();
        throw invalid();
      }
      const operation = crypto.randomUUID(), now = new Date().toISOString();
      const condition = "EXISTS(SELECT 1 FROM passkeys WHERE id=? AND user_id=? AND last_use_id=? AND revoked_at IS NULL)";
      const session = await identity.session({ id: user!.id, email: user!.email, displayName: user!.display_name }, trace, "passkey", condition, [credential!.id, user!.id, operation]);
      const results = await db.batch([
        db.prepare("UPDATE passkeys SET counter=?,last_used_at=?,last_use_id=?,backed_up=? WHERE id=? AND user_id=? AND counter=? AND revoked_at IS NULL").bind(verification.authenticationInfo.newCounter, now, operation, verification.authenticationInfo.credentialBackedUp ? 1 : 0, credential!.id, user!.id, credential!.counter),
        ...session.statements,
      ]);
      if (!results[0].meta.changes) throw invalid();
      return { user: session.user, token: session.token };
    },
    async revoke(request: Request, user: SessionUser | null, id: string, trace: TraceContext) {
      await freshSession(request, user);
      const now = new Date().toISOString();
      const results = await db.batch([
        db.prepare("UPDATE passkeys SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL AND ((SELECT password_hash FROM users WHERE id=?)<>'!' OR (SELECT COUNT(*) FROM passkeys WHERE user_id=? AND revoked_at IS NULL)>1)").bind(now, id, user!.id, user!.id, user!.id),
        identity.auditStatement(createAudit(identity.auditContext(user!.id, "human", "_system", trace), "passkey.revoke", user!.id, "allowed"), "EXISTS(SELECT 1 FROM passkeys WHERE id=? AND user_id=? AND revoked_at=?)", [id, user!.id, now]),
      ]);
      if (!results[0].meta.changes) throw new DomainError("PASSKEY_NOT_REMOVABLE", "Keep at least one passkey when the account has no recovery password", 409);
      return { revoked: true };
    },
  };
}
