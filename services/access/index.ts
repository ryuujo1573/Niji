import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import type { StoreApi } from "@zako.tv/control-protocol";
import { DomainError, type InvocationContext, type Membership, type Role } from "@zako.tv/identity-protocol";
import { createAudit } from "@zako.tv/security";

import { random, equal, passwordHash, signature, identityStorage } from "./internal.ts";
export { createEnrollment } from "./enrollment.ts";
export { createPasskeys } from "./passkeys.ts";

export interface SessionUser { id: string; email: string; displayName: string }
export interface BootstrapUser extends SessionUser { password: string; memberships: Array<{ tenantId: string; roles: Role[] }> }
export interface TraceContext { traceId: string; spanId: string; parentSpanId?: string }
export interface LoginOptions { networkId?: string; trace?: TraceContext }
export function traceContext(request: Request): TraceContext {
  const value = request.headers.get("traceparent") ?? "";
  const match = /^00-([a-f0-9]{32})-([a-f0-9]{16})-[a-f0-9]{2}$/.exec(value);
  const valid = match && !/^0+$/.test(match[1]) && !/^0+$/.test(match[2]);
  return { traceId: valid ? match[1] : crypto.randomUUID().replaceAll("-", ""), spanId: crypto.randomUUID().replaceAll("-", "").slice(0, 16), ...(valid ? { parentSpanId: match[2] } : {}) };
}
export function createAccess(db: D1Database, store: StoreApi, secret: string) {
  if (typeof secret !== "string" || secret.length < 32) throw new DomainError("INVALID_SECRET", "Session configuration is unavailable", 503);
  const { auditStatement, auditContext, sessionId, consumeAttempt, session: prepareSession } = identityStorage(db, secret);
  return {
    async bootstrap(provided: string, expected: string, users: BootstrapUser[], trace?: TraceContext) {
      if (typeof expected !== "string" || expected.length < 32 || typeof provided !== "string" || !await equal(provided, expected)) throw new DomainError("UNAUTHORIZED", "Bootstrap authorization required", 401);
      const current = await db.prepare("SELECT COUNT(*) AS count FROM users").first<{ count: number }>();
      if (current?.count) throw new DomainError("ALREADY_INITIALIZED", "This distribution has already been initialized", 409);
      if (!Array.isArray(users) || users.length < 2 || users.length > 12) throw new DomainError("INVALID_USERS", "Provide between two and twelve initial users");
      const statements: D1PreparedStatement[] = [];
      const now = new Date().toISOString();
      const ids = new Set<string>();
      const emails = new Set<string>();
      for (const user of users) {
        if (!user || typeof user.id !== "string" || !/^[a-z0-9-]{3,64}$/.test(user.id) || typeof user.email !== "string" || user.email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email) || typeof user.password !== "string" || user.password.length < 16 || user.password.length > 256 || typeof user.displayName !== "string" || !user.displayName.trim() || user.displayName.length > 120 || !Array.isArray(user.memberships) || !user.memberships.length) throw new DomainError("INVALID_USER", "Invalid bootstrap identity or password");
        if (ids.has(user.id) || emails.has(user.email.toLowerCase())) throw new DomainError("INVALID_USER", "Bootstrap identities must be unique");
        ids.add(user.id); emails.add(user.email.toLowerCase());
        const tenants = new Set<string>();
        for (const membership of user.memberships) {
          if (!membership || typeof membership.tenantId !== "string" || !/^[a-z][a-z0-9-]{0,62}$/.test(membership.tenantId) || tenants.has(membership.tenantId) || !Array.isArray(membership.roles) || membership.roles.length === 0 || membership.roles.some(role => !["author", "reviewer", "admin", "viewer"].includes(role)) || new Set(membership.roles).size !== membership.roles.length) throw new DomainError("INVALID_MEMBERSHIP", "Invalid membership");
          tenants.add(membership.tenantId);
        }
      }
      for (const user of users) {
        const salt = random();
        const encoded = `${salt}:${await passwordHash(user.password, salt)}`;
        statements.push(db.prepare("INSERT INTO users(id,email,password_hash,display_name,created_at) VALUES(?,?,?,?,?)").bind(user.id, user.email.toLowerCase(), encoded, user.displayName, now));
      }
      statements.unshift(db.prepare("INSERT INTO records(tenant_id,kind,id,revision,body,mutation_id,created_at,updated_at) VALUES('_system','bootstrap','initialized',1,'{}',?,?,?)").bind(crypto.randomUUID(), now, now));
      for (const user of users) for (const membership of user.memberships) {
        const value: Membership = { userId: user.id, roles: membership.roles, active: true };
        statements.push(db.prepare("INSERT INTO records(tenant_id,kind,id,revision,body,mutation_id,created_at,updated_at) VALUES(?,'membership',?,1,?,?,?,?)").bind(membership.tenantId, user.id, JSON.stringify(value), crypto.randomUUID(), now, now));
        statements.push(auditStatement(createAudit(auditContext("bootstrap", "workload", membership.tenantId, trace), "membership.grant", user.id, "allowed", { roles: membership.roles })));
      }
      statements.push(auditStatement(createAudit(auditContext("bootstrap", "workload", "_system", trace), "identity.bootstrap", "distribution", "allowed", { users: users.map(user => user.id) })));
      await db.batch(statements);
      return { initialized: true, users: users.map(({ id, email }) => ({ id, email })) };
    },
    async login(email: string, password: string, options: LoginOptions = {}) {
      if (typeof email !== "string" || email.length > 200 || !email.trim() || typeof password !== "string" || password.length > 256) throw new DomainError("UNAUTHORIZED", "Invalid credentials", 401);
      const normalized = email.toLowerCase().trim();
      const accountKey = `account:${await signature(normalized, secret)}`;
      try {
        if (options.networkId) {
          if (options.networkId.length > 128) throw new DomainError("INVALID_NETWORK", "Invalid connection context");
          await consumeAttempt(`network:${await signature(options.networkId, secret)}`, 30);
        }
        await consumeAttempt(accountKey, 5);
      } catch (error) {
        await auditStatement(createAudit(auditContext("anonymous", "human", "_system", options.trace), "identity.login", accountKey, "denied", { code: error instanceof DomainError ? error.code : "RATE_LIMIT_UNAVAILABLE" })).run();
        throw error;
      }
      const user = await db.prepare("SELECT * FROM users WHERE email=?").bind(normalized).first<{ id: string; email: string; password_hash: string; display_name: string }>();
      const [salt, expected] = user?.password_hash.split(":") ?? ["invalid", "invalid"];
      const actual = await passwordHash(password, salt);
      if (!user || !await equal(actual, expected)) {
        await auditStatement(createAudit(auditContext("anonymous", "human", "_system", options.trace), "identity.login", accountKey, "denied")).run();
        throw new DomainError("UNAUTHORIZED", "Invalid credentials", 401);
      }
      const session = await prepareSession({ id: user.id, email: user.email, displayName: user.display_name }, options.trace, "password");
      await db.batch([...session.statements, db.prepare("DELETE FROM auth_attempts WHERE key=?").bind(accountKey)]);
      return { user: session.user, token: session.token };
    },
    async user(request: Request): Promise<SessionUser | null> {
      const stored = await sessionId(request);
      if (!stored) return null;
      const user = await db.prepare("SELECT users.id,users.email,users.display_name FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.id=? AND sessions.expires_at>?").bind(stored, new Date().toISOString()).first<{ id: string; email: string; display_name: string }>();
      return user ? { id: user.id, email: user.email, displayName: user.display_name } : null;
    },
    async logout(request: Request) {
      const id = await sessionId(request);
      if (id) await db.prepare("DELETE FROM sessions WHERE id=?").bind(id).run();
    },
    async context(request: Request, user: SessionUser | null, tenantId: string, trace: TraceContext): Promise<InvocationContext> {
      if (!user) {
        await store.audit(createAudit(auditContext("anonymous", "human", tenantId, trace), "identity.access", tenantId, "denied", { code: "UNAUTHORIZED" }));
        throw new DomainError("UNAUTHORIZED", "Sign in to continue", 401);
      }
      const membership = await store.get<Membership>(tenantId, "membership", user.id);
      if (!membership?.value.active || membership.tenantId !== tenantId || membership.kind !== "membership" || membership.id !== user.id || membership.value.userId !== user.id || !Number.isSafeInteger(membership.revision) || membership.revision < 1 || !Array.isArray(membership.value.roles) || !membership.value.roles.length || membership.value.roles.some(role => !["author", "reviewer", "admin", "viewer"].includes(role))) {
        await store.audit(createAudit(auditContext(user.id, "human", tenantId, trace), "identity.access", tenantId, "denied", { code: "FORBIDDEN" }));
        throw new DomainError("FORBIDDEN", "You do not have access to this workspace", 403);
      }
      const requestedId = request.headers.get("idempotency-key");
      if (requestedId && !/^[a-zA-Z0-9:_-]{8,128}$/.test(requestedId)) throw new DomainError("INVALID_OPERATION", "Invalid idempotency key");
      return { tenantId, actorId: user.id, actorKind: "human", initiatorId: user.id, roles: membership.value.roles, membershipRevision: membership.revision, traceId: trace.traceId, spanId: trace.spanId, operationId: requestedId ?? crypto.randomUUID() };
    },
  };
}
