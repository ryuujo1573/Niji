import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { D1Database } from "@cloudflare/workers-types";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { createD1Store } from "@zako.tv/persistence";
import type { MailMessage } from "@zako.tv/mail-protocol";
import type { RegistrationPolicy } from "@zako.tv/identity-protocol";
import { createAccess, createEnrollment, createPasskeys, type SessionUser } from "./index.ts";
import { deployment } from "../../deploy/enterprise/config.ts";

const { Miniflare, convertV4MiniflareOptions } = createRequire(import.meta.resolve("wrangler"))("miniflare");
const emulator = new Miniflare(convertV4MiniflareOptions({ modules: true, script: "export default {fetch() {return new Response('identity tests')}}", compatibilityDate: deployment.spec.infrastructure.compatibilityDate, d1Databases: ["DB"] }));
const secret = "identity-test-session-secret-longer-than-32-characters", operatorSecret = "identity-test-bootstrap-secret-longer-than-32-characters";
const origin = "https://studio.example.test", trace = { traceId: "a".repeat(32), spanId: "b".repeat(16) };
const policy: RegistrationPolicy = { mode: "invite-only", invitationTtlSeconds: 172800, challengeTtlSeconds: 300, origins: [origin], rpName: "FCMS tests", sender: "invites@example.test" };
let db: D1Database;
let access: ReturnType<typeof createAccess>, enrollment: ReturnType<typeof createEnrollment>, passkeys: ReturnType<typeof createPasskeys>;
let sent: MailMessage[], failMail: boolean;
const request = (token?: string, extra: Record<string, string> = {}) => new Request(origin, { headers: { ...(token ? { cookie: `pub_session=${token}` } : {}), ...extra } });
const operator = () => request(undefined, { "x-bootstrap-token": operatorSecret });
const grant = (tenantId: string, roles = ["admin"]) => ({ tenantId, roles });
const tokenOf = (invitation: { registrationURL?: string }) => new URL(invitation.registrationURL!).hash.slice("#token=".length);
const count = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<{ count: number }>())!.count;
const adminInput = { id: "admin", email: "admin@example.test", displayName: "Admin", password: "admin-password-longer-than-sixteen", memberships: [{ tenantId: "alpha", roles: ["admin" as const] }, { tenantId: "beta", roles: ["admin" as const] }] };

beforeAll(async () => {
  db = await emulator.getD1Database("DB");
  for (const file of readdirSync(new URL("../../deploy/enterprise/", import.meta.url)).filter(file => file.endsWith(".sql")).sort()) {
    await db.batch(readFileSync(new URL(`../../deploy/enterprise/${file}`, import.meta.url), "utf8").split(";").map(sql => sql.trim()).filter(Boolean).map(sql => db.prepare(sql)));
  }
}, 20_000);
afterAll(async () => { await emulator.dispose(); });
beforeEach(async () => {
  await db.prepare("DROP TRIGGER IF EXISTS fail_identity_audit").run();
  for (const table of ["passkey_challenges", "passkeys", "sessions", "invitations", "users", "auth_attempts", "audit", "records", "operations"]) await db.prepare(`DELETE FROM ${table}`).run();
  const store = createD1Store(db);
  access = createAccess(db, store, secret);
  sent = []; failMail = false;
  enrollment = createEnrollment({ db, store, secret, operatorSecret, policy, tenantIds: ["alpha", "beta"], mailer: { async send(message) { if (failMail) throw new Error("Mail unavailable"); sent.push(message); return { provider: "test", messageId: "test-receipt", acceptedAt: new Date().toISOString() }; } } });
  passkeys = createPasskeys(db, secret, policy);
  await access.bootstrap(operatorSecret, operatorSecret, [adminInput, { id: "author", email: "author@example.test", displayName: "Author", password: "author-password-longer-than-sixteen", memberships: [{ tenantId: "alpha", roles: ["author"] }] }]);
});
async function issue(email = "invited@example.test", memberships = [grant("alpha"), grant("beta")]) {
  return enrollment.invite(operator(), null, { email, memberships, delivery: "manual" }, trace);
}
async function enroll(email = "invited@example.test", password?: string) {
  const invitation = await issue(email);
  const session = await enrollment.verify({ token: tokenOf(invitation), displayName: "Invited user", ...(password ? { password } : {}) }, trace);
  return { invitation, session };
}
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest();
function authenticator() {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = keys.publicKey.export({ format: "jwk" });
  const id = randomBytes(32);
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]));
  return {
    id: id.toString("base64url"),
    registration(options: { challenge: string }, settings: { origin?: string; rpId?: string; verified?: boolean; crossOrigin?: boolean } = {}) {
      const client = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin: settings.origin ?? origin, crossOrigin: settings.crossOrigin ?? false }));
      const size = Buffer.alloc(2); size.writeUInt16BE(id.length);
      const data = Buffer.concat([sha(settings.rpId ?? new URL(origin).hostname), Buffer.from([settings.verified === false ? 0x41 : 0x45]), Buffer.alloc(4), Buffer.alloc(16), size, id, cose]);
      return { id: id.toString("base64url"), rawId: id.toString("base64url"), type: "public-key", response: { clientDataJSON: client.toString("base64url"), attestationObject: Buffer.from(isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", data]]) as never)).toString("base64url"), transports: ["internal"] }, clientExtensionResults: {}, authenticatorAttachment: "platform" };
    },
    assertion(options: { challenge: string }, userId: string, settings: { origin?: string; rpId?: string; verified?: boolean; counter?: number; invalidSignature?: boolean; crossOrigin?: boolean } = {}) {
      const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: options.challenge, origin: settings.origin ?? origin, crossOrigin: settings.crossOrigin ?? false }));
      const counter = Buffer.alloc(4); counter.writeUInt32BE(settings.counter ?? 1);
      const data = Buffer.concat([sha(settings.rpId ?? new URL(origin).hostname), Buffer.from([settings.verified === false ? 0x01 : 0x05]), counter]);
      const signature = settings.invalidSignature ? randomBytes(70) : sign("sha256", Buffer.concat([data, sha(client)]), keys.privateKey);
      return { id: id.toString("base64url"), rawId: id.toString("base64url"), type: "public-key", response: { clientDataJSON: client.toString("base64url"), authenticatorData: data.toString("base64url"), signature: signature.toString("base64url"), userHandle: Buffer.from(userId).toString("base64url") }, clientExtensionResults: {}, authenticatorAttachment: "platform" };
    },
  };
}
async function addKey(user: SessionUser, token: string, key = authenticator()) {
  const options = await passkeys.registrationOptions(request(token), user, { name: "Test device" });
  await passkeys.register(request(token), user, { requestId: options.requestId, response: key.registration(options.optionsJSON) }, trace);
  return key;
}
async function authenticate(key: ReturnType<typeof authenticator>, user: SessionUser, settings = {}) {
  const options = await passkeys.authenticationOptions(request());
  return passkeys.authenticate(request(undefined, { cookie: `pub_webauthn=${options.binding}` }), { requestId: options.requestId, response: key.assertion(options.optionsJSON, user.id, settings) }, trace);
}

describe("invite-only identity in native D1", () => {
  test("invitations inherit their application mount without changing root callers", async () => {
    const mounted = createEnrollment({ db, store: createD1Store(db), secret, operatorSecret, policy, tenantIds: ["alpha", "beta"], basePath: "/pub", mailer: { async send(message) { sent.push(message); return { provider: "test", messageId: "mounted", acceptedAt: new Date().toISOString() }; } } });
    const manual = await mounted.invite(operator(), null, { email: "mounted@example.test", memberships: [grant("alpha")], delivery: "manual" }, trace);
    expect(new URL(manual.registrationURL!).pathname).toBe("/pub/register");
    await mounted.invite(operator(), null, { email: "mail@example.test", memberships: [grant("alpha")] }, trace);
    expect(sent[0]!.text).toContain(`${origin}/pub/register#token=`);
    expect(new URL((await issue()).registrationURL!).pathname).toBe("/register");
  });
  test("no account or grants exist before verification; one token grants both tenants atomically", async () => {
    const invitation = await issue("Invited@Example.Test");
    const token = tokenOf(invitation);
    expect(await count("users")).toBe(2);
    expect(await count("sessions")).toBe(0);
    const stored = await db.prepare("SELECT token_hash FROM invitations WHERE id=?").bind(invitation.id).first<{ token_hash: string }>();
    expect(stored!.token_hash).not.toBe(token);
    expect(JSON.stringify(await enrollment.inspect(token))).not.toContain(token);
    const session = await enrollment.verify({ token, displayName: "Invited user" }, trace);
    expect((await access.user(request(session.token)))?.email).toBe("invited@example.test");
    expect((await db.prepare("SELECT body FROM records WHERE kind='membership' AND id=? ORDER BY tenant_id").bind(session.user.id).all<{ body: string }>()).results.map(row => JSON.parse(row.body).roles)).toEqual([["admin"], ["admin"]]);
    expect(await db.prepare("SELECT email_verified_at FROM users WHERE id=?").bind(session.user.id).first()).toMatchObject({ email_verified_at: expect.any(String) });
    await expect(enrollment.verify({ token, displayName: "Replay" }, trace)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
  });
  test("forged, expired, revoked and superseded invitations do not register", async () => {
    await expect(enrollment.inspect("a".repeat(64))).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    const old = await issue(); await issue();
    await expect(enrollment.verify({ token: tokenOf(old), displayName: "Old" }, trace)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    const expired = await issue("expired@example.test");
    await db.prepare("UPDATE invitations SET expires_at='2000-01-01' WHERE id=?").bind(expired.id).run();
    await expect(enrollment.inspect(tokenOf(expired))).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    const revoked = await issue("revoked@example.test");
    await enrollment.revoke(operator(), null, revoked.id, trace);
    await expect(enrollment.inspect(tokenOf(revoked))).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    expect(await count("users")).toBe(2);
  });
  test("uninvited registration and client-supplied role escalation fail", async () => {
    await expect(enrollment.verify({ token: "f".repeat(64), displayName: "Uninvited" }, trace)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    const invitation = await issue();
    await expect(enrollment.verify({ token: tokenOf(invitation), displayName: "Escalation", memberships: [grant("other")] }, trace)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(enrollment.invite(operator(), null, { email: "bad@example.test", memberships: [grant("other")] }, trace)).rejects.toMatchObject({ code: "INVALID_GRANTS" });
  });
  test("only an administrator in every invited tenant may issue grants", async () => {
    const author = { id: "author", email: "author@example.test", displayName: "Author" };
    await expect(enrollment.invite(request(), author, { email: "new@example.test", memberships: [grant("alpha")] }, trace)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await db.prepare("UPDATE records SET revision=2,body=? WHERE tenant_id='beta' AND kind='membership' AND id='admin'").bind(JSON.stringify({ userId: "admin", active: true, roles: ["viewer"] })).run();
    await expect(enrollment.invite(request(), adminInput, { email: "new@example.test", memberships: [grant("alpha"), grant("beta")] }, trace)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(enrollment.invite(request(), adminInput, { email: "new@example.test", memberships: [grant("alpha")], delivery: "manual" }, trace)).rejects.toMatchObject({ code: "INVALID_DELIVERY" });
  });
  test("issuer revocation after sending prevents every acceptance side effect", async () => {
    const invitation = await enrollment.invite(request(), adminInput, { email: "new@example.test", memberships: [grant("alpha"), grant("beta")] }, trace);
    const token = /#token=([a-f0-9]{64})/.exec(sent[0].text)![1];
    await db.prepare("UPDATE records SET revision=revision+1 WHERE tenant_id='beta' AND kind='membership' AND id='admin'").run();
    await expect(enrollment.verify({ token, displayName: "Revoked grant" }, trace)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    expect(await count("users")).toBe(2);
    expect(await count("sessions")).toBe(0);
    expect(await db.prepare("SELECT accepted_at FROM invitations WHERE id=?").bind(invitation.id).first<{ accepted_at: string | null }>()).toEqual({ accepted_at: null });
  });
  test("audit failure rolls verification, grants and session back", async () => {
    const invitation = await issue();
    await db.prepare("CREATE TRIGGER fail_identity_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'Audit unavailable'); END").run();
    await expect(enrollment.verify({ token: tokenOf(invitation), displayName: "Atomic" }, trace)).rejects.toThrow();
    expect(await count("users")).toBe(2);
    expect(await count("sessions")).toBe(0);
    expect(await db.prepare("SELECT accepted_at FROM invitations WHERE id=?").bind(invitation.id).first<{ accepted_at: string | null }>()).toEqual({ accepted_at: null });
  });
  test("concurrent token consumption creates exactly one account and two grants", async () => {
    const invitation = await issue();
    const results = await Promise.allSettled(["One", "Two"].map(displayName => enrollment.verify({ token: tokenOf(invitation), displayName }, trace)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(await count("users")).toBe(3); expect(await count("sessions")).toBe(1);
  });
  test("email receipt is distinct from verification and failed sending revokes its link", async () => {
    const invitation = await enrollment.invite(operator(), null, { email: "mail@example.test", memberships: [grant("alpha")] }, trace);
    expect(invitation).toMatchObject({ deliveryStatus: "accepted", receipt: { messageId: "test-receipt" } });
    expect(sent).toHaveLength(1); expect(sent[0].html).toContain("/register#token=");
    expect(await count("users")).toBe(2);
    failMail = true;
    await expect(enrollment.invite(operator(), null, { email: "failed@example.test", memberships: [grant("alpha")] }, trace)).rejects.toMatchObject({ code: "INVITATION_SEND_UNCONFIRMED" });
    expect(await db.prepare("SELECT delivery_status,revoked_at FROM invitations WHERE email='failed@example.test'").first()).toMatchObject({ delivery_status: "failed", revoked_at: expect.any(String) });
  });
  test("interrupted passwordless setup resumes without new grants, only until the first credential", async () => {
    const { session, invitation } = await enroll();
    await access.logout(request(session.token));
    const grants = await count("records");
    expect(await enrollment.inspect(tokenOf(invitation))).toMatchObject({ enrollmentPending: true });
    const resumed = await enrollment.resume({ token: tokenOf(invitation) }, trace);
    expect(resumed.user.id).toBe(session.user.id);
    expect(await count("records")).toBe(grants);
    expect(await count("users")).toBe(3);
    expect(await db.prepare("SELECT COUNT(*) AS count FROM audit WHERE action='membership.grant' AND resource_id=?").bind(session.user.id).first<{ count: number }>()).toEqual({ count: 2 });
    await addKey(resumed.user, resumed.token);
    await expect(enrollment.resume({ token: tokenOf(invitation) }, trace)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    await expect(enrollment.inspect(tokenOf(invitation))).rejects.toMatchObject({ code: "INVITATION_INVALID" });
  });
  test("continuation cannot replace a password or outlive the invitation", async () => {
    const recovered = await enroll("password@example.test", "a-strong-recovery-password");
    await expect(enrollment.resume({ token: tokenOf(recovered.invitation) }, trace)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
    const pending = await enroll();
    await db.prepare("UPDATE invitations SET expires_at='2000-01-01' WHERE id=?").bind(pending.invitation.id).run();
    await expect(enrollment.resume({ token: tokenOf(pending.invitation) }, trace)).rejects.toMatchObject({ code: "INVITATION_INVALID" });
  });
  test("existing password identities and optional recovery passwords retain access", async () => {
    await expect(enrollment.invite(operator(), null, { email: adminInput.email, memberships: [grant("alpha")] }, trace)).rejects.toMatchObject({ code: "ACCOUNT_EXISTS" });
    expect((await access.login(adminInput.email, adminInput.password)).user.id).toBe("admin");
    const registered = await enroll("recovery@example.test", "a-distinct-recovery-password");
    expect((await access.login("recovery@example.test", "a-distinct-recovery-password")).user.id).toBe(registered.session.user.id);
    const passwordless = await enroll("passwordless@example.test");
    await expect(access.login(passwordless.session.user.email, "!")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("cryptographic passkeys in native D1", () => {
  test("registers a real ES256 credential and signs into the same tenant-bound account", async () => {
    const { session } = await enroll();
    const key = await addKey(session.user, session.token);
    const signedIn = await authenticate(key, session.user);
    expect(await access.user(request(signedIn.token))).toEqual(session.user);
    expect((await passkeys.list(session.user)).passkeys).toHaveLength(1);
    expect(await db.prepare("SELECT counter FROM passkeys WHERE id=?").bind(key.id).first<{ counter: number }>()).toEqual({ counter: 1 });
    expect(await db.prepare("SELECT COUNT(*) AS count FROM audit WHERE action='identity.login' AND json_extract(details,'$.method')='passkey'").first<{ count: number }>()).toEqual({ count: 1 });
  });
  test("enrollment requires a recent live session and binds its challenge to that session", async () => {
    await expect(passkeys.registrationOptions(request(), null, { name: "Denied" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const session = await access.login(adminInput.email, adminInput.password);
    const second = await access.login(adminInput.email, adminInput.password);
    const options = await passkeys.registrationOptions(request(session.token), session.user, { name: "Bound" });
    const key = authenticator();
    await expect(passkeys.register(request(second.token), second.user, { requestId: options.requestId, response: key.registration(options.optionsJSON) }, trace)).rejects.toMatchObject({ code: "PASSKEY_INVALID" });
    await db.prepare("UPDATE sessions SET created_at='2000-01-01'").run();
    await expect(passkeys.registrationOptions(request(session.token), session.user, { name: "Stale" })).rejects.toMatchObject({ code: "RECENT_LOGIN_REQUIRED" });
  });
  test("registration rejects wrong origin, RP hash and missing user verification", async () => {
    const { session } = await enroll();
    for (const settings of [{ origin: "https://attacker.test" }, { rpId: "attacker.test" }, { verified: false }, { crossOrigin: true }]) {
      const options = await passkeys.registrationOptions(request(session.token), session.user, { name: "Invalid" });
      await expect(passkeys.register(request(session.token), session.user, { requestId: options.requestId, response: authenticator().registration(options.optionsJSON, settings) }, trace)).rejects.toMatchObject({ code: "PASSKEY_INVALID" });
    }
    expect(await count("passkeys")).toBe(0);
  });
  test("authentication checks origin, RP hash, UV, signature and user handle", async () => {
    const { session } = await enroll(); const key = await addKey(session.user, session.token);
    for (const settings of [{ origin: "https://attacker.test" }, { rpId: "attacker.test" }, { verified: false }, { invalidSignature: true }, { crossOrigin: true }]) await expect(authenticate(key, session.user, settings)).rejects.toMatchObject({ code: "PASSKEY_INVALID" });
    await expect(authenticate(key, { ...session.user, id: "another-user" })).rejects.toMatchObject({ code: "PASSKEY_INVALID" });
    expect(await count("sessions")).toBe(1);
  });
  test("assertions are single-use and cannot move between browsers", async () => {
    const { session } = await enroll(); const key = await addKey(session.user, session.token);
    const options = await passkeys.authenticationOptions(request());
    const input = { requestId: options.requestId, response: key.assertion(options.optionsJSON, session.user.id) };
    await expect(passkeys.authenticate(request(undefined, { cookie: `pub_webauthn=${"f".repeat(64)}` }), input, trace)).rejects.toMatchObject({ code: "PASSKEY_INVALID" });
    const bound = request(undefined, { cookie: `pub_webauthn=${options.binding}` });
    await passkeys.authenticate(bound, input, trace);
    await expect(passkeys.authenticate(bound, input, trace)).rejects.toMatchObject({ code: "PASSKEY_INVALID" });
  });
  test("expired challenges and non-increasing signature counters do not create sessions", async () => {
    const { session } = await enroll(); const key = await addKey(session.user, session.token);
    const options = await passkeys.authenticationOptions(request());
    await db.prepare("UPDATE passkey_challenges SET expires_at='2000-01-01'").run();
    await expect(passkeys.authenticate(request(undefined, { cookie: `pub_webauthn=${options.binding}` }), { requestId: options.requestId, response: key.assertion(options.optionsJSON, session.user.id) }, trace)).rejects.toMatchObject({ code: "PASSKEY_INVALID" });
    await authenticate(key, session.user);
    await expect(authenticate(key, session.user, { counter: 1 })).rejects.toMatchObject({ code: "PASSKEY_INVALID" });
    expect(await count("sessions")).toBe(2);
  });
  test("audit failure rolls back counter and session; consumed challenge stays unusable", async () => {
    const { session } = await enroll(); const key = await addKey(session.user, session.token);
    await db.prepare("CREATE TRIGGER fail_identity_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'Audit unavailable'); END").run();
    await expect(authenticate(key, session.user)).rejects.toThrow();
    expect(await count("sessions")).toBe(1);
    expect(await db.prepare("SELECT counter FROM passkeys WHERE id=?").bind(key.id).first<{ counter: number }>()).toEqual({ counter: 0 });
  });
  test("revocation is account-scoped and cannot remove the last passwordless key", async () => {
    const { session } = await enroll(); const first = await addKey(session.user, session.token);
    await expect(passkeys.revoke(request(session.token), session.user, first.id, trace)).rejects.toMatchObject({ code: "PASSKEY_NOT_REMOVABLE" });
    await addKey(session.user, session.token);
    const admin = await access.login(adminInput.email, adminInput.password);
    await expect(passkeys.revoke(request(admin.token), admin.user, first.id, trace)).rejects.toMatchObject({ code: "PASSKEY_NOT_REMOVABLE" });
    await passkeys.revoke(request(session.token), session.user, first.id, trace);
    await expect(authenticate(first, session.user)).rejects.toMatchObject({ code: "PASSKEY_INVALID" });
    expect((await passkeys.list(session.user)).passkeys).toHaveLength(1);
  });
  test("existing password users can add a passkey without new verification prerequisites", async () => {
    const session = await access.login(adminInput.email, adminInput.password);
    const key = await addKey(session.user, session.token);
    expect((await authenticate(key, session.user)).user.id).toBe("admin");
    await passkeys.revoke(request(session.token), session.user, key.id, trace);
    expect((await access.login(adminInput.email, adminInput.password)).user.id).toBe("admin");
  });
});
