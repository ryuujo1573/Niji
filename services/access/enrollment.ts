import type { D1Database } from "@cloudflare/workers-types";
import type { StoreApi } from "@zako.tv/control-protocol";
import { DomainError, type InvitationGrant, type Membership, type RegistrationPolicy, type Role } from "@zako.tv/identity-protocol";
import type { Mailer } from "@zako.tv/mail-protocol";
import { createAudit, object, text } from "@zako.tv/security";
import type { SessionUser, TraceContext } from "./index.ts";
import { equal, hash, identityStorage, passwordHash, random } from "./internal.ts";

interface InvitationRow {
  id: string; token_hash: string; email: string; grants: string; issuer_id: string; issuer_kind: "human" | "operator";
  created_at: string; expires_at: string; accepted_at: string | null; accepted_by: string | null; revoked_at: string | null;
  delivery_status: "manual" | "pending" | "accepted" | "failed"; message_id: string | null; sent_at: string | null;
}
interface EnrollmentOptions { db: D1Database; store: StoreApi; secret: string; operatorSecret: string; policy: RegistrationPolicy; tenantIds: string[]; mailer: Mailer; basePath?: string }
const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
export function registrationOrigin(request: Request, policy: RegistrationPolicy) {
  const origin = new URL(request.url).origin;
  if (!policy.origins.includes(origin)) throw new DomainError("ORIGIN_UNAVAILABLE", "Account enrollment is not enabled on this origin", 403);
  return origin;
}
const summary = (row: InvitationRow) => ({ id: row.id, email: row.email, memberships: (JSON.parse(row.grants) as InvitationGrant[]).map(({ tenantId, roles }) => ({ tenantId, roles })), createdAt: row.created_at, expiresAt: row.expires_at, acceptedAt: row.accepted_at, revokedAt: row.revoked_at, deliveryStatus: row.delivery_status, messageId: row.message_id, sentAt: row.sent_at });
export function createEnrollment(options: EnrollmentOptions) {
  const { db, store, secret, operatorSecret, policy, tenantIds, mailer, basePath = "" } = options;
  const identity = identityStorage(db, secret);
  const operator = async (request: Request) => {
    const value = request.headers.get("x-bootstrap-token");
    return !!value && operatorSecret.length >= 32 && await equal(value, operatorSecret);
  };
  const grantsInput = (value: unknown): InvitationGrant[] => {
    if (!Array.isArray(value) || !value.length || value.length > tenantIds.length) throw new DomainError("INVALID_GRANTS", "Select the invited workspaces and roles");
    const seen = new Set<string>();
    return value.map(grant => {
      object(grant, ["tenantId", "roles"], "Invitation membership");
      if (typeof grant.tenantId !== "string" || !tenantIds.includes(grant.tenantId) || seen.has(grant.tenantId)) throw new DomainError("INVALID_GRANTS", "Unknown or repeated workspace");
      if (!Array.isArray(grant.roles) || !grant.roles.length || grant.roles.some(role => !["viewer", "author", "reviewer", "admin"].includes(role)) || new Set(grant.roles).size !== grant.roles.length) throw new DomainError("INVALID_GRANTS", "Select valid roles");
      seen.add(grant.tenantId);
      return { tenantId: grant.tenantId, roles: grant.roles as Role[] };
    });
  };
  const authorize = async (request: Request, user: SessionUser | null, grants: InvitationGrant[], trace?: TraceContext) => {
    if (await operator(request)) return { id: "operator", kind: "operator" as const, grants };
    if (!user) {
      await identity.auditStatement(createAudit(identity.auditContext("anonymous", "human", "_system", trace), "invitation.access", "invitations", "denied")).run();
      throw new DomainError("UNAUTHORIZED", "Sign in to manage invitations", 401);
    }
    const scoped = [];
    for (const grant of grants) {
      const membership = await store.get<Membership>(grant.tenantId, "membership", user.id);
      if (!membership?.value.active || membership.tenantId !== grant.tenantId || membership.kind !== "membership" || membership.id !== user.id || membership.value.userId !== user.id || !Number.isSafeInteger(membership.revision) || membership.revision < 1 || !Array.isArray(membership.value.roles) || !membership.value.roles.includes("admin")) {
        await identity.auditStatement(createAudit(identity.auditContext(user.id, "human", grant.tenantId, trace), "invitation.access", "invitations", "denied")).run();
        throw new DomainError("FORBIDDEN", "Administrator access is required in every invited workspace", 403);
      }
      scoped.push({ ...grant, issuerRevision: membership.revision });
    }
    return { id: user.id, kind: "human" as const, grants: scoped };
  };
  const guard = (issuerId: string, kind: string, grants: InvitationGrant[]) => {
    if (kind === "operator") return { sql: "1", values: [] as (string | number)[] };
    return { sql: grants.map(() => "EXISTS(SELECT 1 FROM records WHERE tenant_id=? AND kind='membership' AND id=? AND revision=? AND json_extract(body,'$.active')=1 AND EXISTS(SELECT 1 FROM json_each(json_extract(body,'$.roles')) WHERE value='admin'))").join(" AND "), values: grants.flatMap(grant => [grant.tenantId, issuerId, grant.issuerRevision!]) };
  };
  const findToken = async (token: unknown): Promise<InvitationRow> => {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) throw new DomainError("INVITATION_INVALID", "This invitation is invalid, expired or already used", 410);
    const row = await db.prepare("SELECT * FROM invitations WHERE token_hash=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>?").bind(await hash(token), new Date().toISOString()).first<InvitationRow>();
    if (!row) throw new DomainError("INVITATION_INVALID", "This invitation is invalid, expired or already used", 410);
    return row;
  };
  const pendingEnrollment = async (token: unknown): Promise<InvitationRow | null> => {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
    return db.prepare("SELECT invitations.* FROM invitations JOIN users ON users.id=invitations.accepted_by WHERE invitations.token_hash=? AND invitations.accepted_at IS NOT NULL AND invitations.revoked_at IS NULL AND invitations.expires_at>? AND users.email=invitations.email AND users.password_hash='!' AND NOT EXISTS(SELECT 1 FROM passkeys WHERE user_id=users.id)").bind(await hash(token), new Date().toISOString()).first<InvitationRow>();
  };
  return {
    async invite(request: Request, user: SessionUser | null, input: unknown, trace: TraceContext) {
      object(input, ["email", "memberships", "delivery"], "Invitation");
      text(input.email, "Email", 200);
      const email = input.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new DomainError("INVALID_EMAIL", "Enter a valid email address");
      const issuer = await authorize(request, user, grantsInput(input.memberships), trace);
      const delivery = input.delivery ?? "email";
      if (delivery !== "email" && !(delivery === "manual" && issuer.kind === "operator")) throw new DomainError("INVALID_DELIVERY", "Invitations are delivered by email");
      const origin = registrationOrigin(request, policy);
      await identity.consumeAttempt(`invitation:${issuer.id}`, 20);
      if (await db.prepare("SELECT id FROM users WHERE email=?").bind(email).first()) throw new DomainError("ACCOUNT_EXISTS", "This account already exists. Sign in with its existing credentials.", 409);
      const token = random(), id = crypto.randomUUID(), now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + policy.invitationTtlSeconds * 1000).toISOString();
      const permission = guard(issuer.id, issuer.kind, issuer.grants);
      const owns = "EXISTS(SELECT 1 FROM invitations WHERE id=?)";
      const results = await db.batch([
        db.prepare(`INSERT INTO invitations(id,token_hash,email,grants,issuer_id,issuer_kind,created_at,expires_at,delivery_status) SELECT ?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM users WHERE email=?) AND ${permission.sql}`).bind(id, await hash(token), email, JSON.stringify(issuer.grants), issuer.id, issuer.kind, now, expiresAt, delivery === "manual" ? "manual" : "pending", email, ...permission.values),
        db.prepare(`UPDATE invitations SET revoked_at=? WHERE email=? AND id<>? AND accepted_at IS NULL AND revoked_at IS NULL AND ${owns}`).bind(now, email, id, id),
        ...issuer.grants.map(grant => identity.auditStatement(createAudit(identity.auditContext(issuer.id, issuer.kind === "operator" ? "workload" : "human", grant.tenantId, trace), "invitation.create", id, "allowed", { email, roles: grant.roles, expiresAt, delivery }), owns, [id])),
      ]);
      if (!results[0].meta.changes) throw new DomainError("INVITATION_CONFLICT", "The invitation could not be issued; check the current account and administrator access", 409);
      const url = `${origin}${basePath}/register#token=${token}`;
      if (delivery === "manual") return { id, email, expiresAt, deliveryStatus: "manual", registrationURL: url };
      try {
        const memberships = issuer.grants.map(grant => `${grant.tenantId}: ${grant.roles.join(", ")}`).join("; ");
        const receipt = await mailer.send({ to: email, subject: "Your FCMS Enterprise Studio invitation", text: `You are invited to FCMS Enterprise Studio.\n\nVerify your email and create your account: ${url}\n\nWorkspace access after verification: ${memberships}.\nThis invitation grants access once and expires at ${expiresAt} (UTC).\n\nOpen the link, confirm your name and email, optionally choose a recovery password, then create a passkey using your device's fingerprint, face, PIN or security key. Existing password access remains available.\n\nIf you did not expect this invitation, ignore it.`, html: `<h1>Your FCMS invitation</h1><p>You are invited to Enterprise Studio.</p><p><a href="${escape(url)}">Verify email and create your account</a></p><p>Access after verification: ${escape(memberships)}.</p><p>This invitation grants access once and expires at ${escape(expiresAt)} (UTC).</p><ol><li>Open the link and confirm your name and email.</li><li>Optionally choose a recovery password.</li><li>Create a passkey using your device's fingerprint, face, PIN or security key.</li></ol><p>If you did not expect this invitation, ignore it.</p>` });
        await db.batch([
          db.prepare("UPDATE invitations SET delivery_status='accepted',message_id=?,sent_at=? WHERE id=?").bind(receipt.messageId, receipt.acceptedAt, id),
          identity.auditStatement(createAudit(identity.auditContext(issuer.id, issuer.kind === "operator" ? "workload" : "human", "_system", trace), "invitation.send", id, "allowed", { provider: receipt.provider, messageId: receipt.messageId })),
        ]);
        return { id, email, expiresAt, deliveryStatus: "accepted", receipt };
      } catch (error) {
        await db.batch([
          db.prepare("UPDATE invitations SET delivery_status='failed',revoked_at=? WHERE id=? AND delivery_status='pending'").bind(new Date().toISOString(), id),
          identity.auditStatement(createAudit(identity.auditContext(issuer.id, issuer.kind === "operator" ? "workload" : "human", "_system", trace), "invitation.send", id, "failed")),
        ]);
        throw error instanceof DomainError ? error : new DomainError("INVITATION_SEND_UNCONFIRMED", "Invitation delivery could not be recorded. Inspect its status before sending another invitation.", 503);
      }
    },
    async inspect(token: unknown) {
      const pending = await pendingEnrollment(token);
      return pending ? { ...summary(pending), enrollmentPending: true } : { ...summary(await findToken(token)), enrollmentPending: false };
    },
    async resume(input: unknown, trace: TraceContext) {
      object(input, ["token"], "Enrollment continuation");
      const invitation = await pendingEnrollment(input.token);
      if (!invitation) throw new DomainError("INVITATION_INVALID", "This enrollment link is expired or setup is already complete", 410);
      const row = await db.prepare("SELECT id,email,display_name FROM users WHERE id=?").bind(invitation.accepted_by).first<{ id: string; email: string; display_name: string }>();
      if (!row) throw new DomainError("INVITATION_INVALID", "This enrollment link is unavailable", 410);
      const user = { id: row.id, email: row.email, displayName: row.display_name };
      const condition = "EXISTS(SELECT 1 FROM invitations JOIN users ON users.id=invitations.accepted_by WHERE invitations.id=? AND users.id=? AND invitations.revoked_at IS NULL AND invitations.expires_at>? AND users.password_hash='!' AND NOT EXISTS(SELECT 1 FROM passkeys WHERE user_id=users.id))";
      const values = [invitation.id, user.id, new Date().toISOString()];
      const session = await identity.session(user, trace, "enrollment-continuation", condition, values);
      const results = await db.batch([...session.statements, identity.auditStatement(createAudit(identity.auditContext(user.id, "human", "_system", trace), "identity.enrollment.resume", user.id, "allowed", { invitationId: invitation.id }), condition, values)]);
      if (!results[0].meta.changes) throw new DomainError("INVITATION_INVALID", "This enrollment link is expired or setup is already complete", 410);
      return { user, token: session.token };
    },
    async verify(input: unknown, trace: TraceContext) {
      object(input, ["token", "displayName", "password"], "Registration");
      text(input.displayName, "Display name", 120);
      if (!input.displayName.trim()) throw new DomainError("INVALID_NAME", "Enter your name");
      const password = input.password;
      if (password !== undefined && (typeof password !== "string" || password.length < 16 || password.length > 256)) throw new DomainError("INVALID_PASSWORD", "Use a recovery password between 16 and 256 characters");
      const invitation = await findToken(input.token);
      const grants = JSON.parse(invitation.grants) as InvitationGrant[];
      const permission = guard(invitation.issuer_id, invitation.issuer_kind, grants);
      const user: SessionUser = { id: crypto.randomUUID(), email: invitation.email, displayName: input.displayName.trim() };
      const now = new Date().toISOString(), salt = random();
      const encoded = password === undefined ? "!" : `${salt}:${await passwordHash(password as string, salt)}`;
      const owns = "EXISTS(SELECT 1 FROM invitations WHERE id=? AND accepted_by=?)";
      const values = [invitation.id, user.id];
      const session = await identity.session(user, trace, "verified-invitation", owns, values);
      const result = await db.batch([
        db.prepare(`UPDATE invitations SET accepted_at=?,accepted_by=? WHERE id=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>? AND ${permission.sql}`).bind(now, user.id, invitation.id, now, ...permission.values),
        db.prepare(`INSERT INTO users(id,email,password_hash,display_name,created_at,email_verified_at) SELECT ?,?,?,?,?,? WHERE ${owns}`).bind(user.id, user.email, encoded, user.displayName, now, now, ...values),
        ...grants.flatMap(grant => [
          db.prepare(`INSERT INTO records(tenant_id,kind,id,revision,body,mutation_id,created_at,updated_at) SELECT ?,'membership',?,1,?,?,?,? WHERE ${owns}`).bind(grant.tenantId, user.id, JSON.stringify({ userId: user.id, roles: grant.roles, active: true }), crypto.randomUUID(), now, now, ...values),
          identity.auditStatement(createAudit(identity.auditContext(user.id, "human", grant.tenantId, trace), "membership.grant", user.id, "allowed", { roles: grant.roles, invitationId: invitation.id, issuedBy: invitation.issuer_id, emailVerified: true }), owns, values),
        ]),
        identity.auditStatement(createAudit(identity.auditContext(user.id, "human", "_system", trace), "identity.email.verify", user.id, "allowed", { invitationId: invitation.id }), owns, values),
        ...session.statements,
      ]);
      if (!result[0].meta.changes) throw new DomainError("INVITATION_INVALID", "This invitation is invalid, expired or its issuer no longer has administrator access", 410);
      return { user, token: session.token, emailVerified: true };
    },
    async list(request: Request, user: SessionUser | null, trace?: TraceContext) {
      const isOperator = await operator(request);
      if (!isOperator && !user) throw new DomainError("UNAUTHORIZED", "Sign in to inspect invitations", 401);
      const rows = (await db.prepare(`SELECT * FROM invitations ${isOperator ? "" : "WHERE issuer_id=?"} ORDER BY created_at DESC LIMIT 100`).bind(...(isOperator ? [] : [user!.id])).all<InvitationRow>()).results;
      const visible = [];
      for (const row of rows) {
        try { await authorize(request, user, JSON.parse(row.grants), trace); visible.push(summary(row)); }
        catch (error) { if (!(error instanceof DomainError && error.status === 403)) throw error; }
      }
      return visible;
    },
    async revoke(request: Request, user: SessionUser | null, id: string, trace: TraceContext) {
      const row = await db.prepare("SELECT * FROM invitations WHERE id=?").bind(id).first<InvitationRow>();
      if (!row) throw new DomainError("NOT_FOUND", "Invitation not found", 404);
      const issuer = await authorize(request, user, JSON.parse(row.grants), trace);
      const permission = guard(issuer.id, issuer.kind, issuer.grants), now = new Date().toISOString();
      const result = await db.batch([
        db.prepare(`UPDATE invitations SET revoked_at=? WHERE id=? AND accepted_at IS NULL AND revoked_at IS NULL AND ${permission.sql}`).bind(now, id, ...permission.values),
        identity.auditStatement(createAudit(identity.auditContext(issuer.id, issuer.kind === "operator" ? "workload" : "human", "_system", trace), "invitation.revoke", id, "allowed"), "EXISTS(SELECT 1 FROM invitations WHERE id=? AND revoked_at=?)", [id, now]),
      ]);
      if (!result[0].meta.changes) throw new DomainError("INVITATION_CONFLICT", "This invitation was already used, revoked or your administrator access changed", 409);
      return { revoked: true };
    },
  };
}
