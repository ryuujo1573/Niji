import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { DomainError, type AuditEntry, type InvocationContext } from "@zako.tv/identity-protocol";
import { createAudit } from "@zako.tv/security";
import type { SessionUser, TraceContext } from "./index.ts";

export const encoder = new TextEncoder();
export const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, "0")).join("");
export const random = () => hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
export const hash = async (value: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
export async function equal(left: string, right: string): Promise<boolean> {
  const [a, b] = await Promise.all([hash(left), hash(right)]);
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}
export async function passwordHash(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: encoder.encode(salt), iterations: 100000, hash: "SHA-256" }, key, 256));
}
export async function signature(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
export function identityStorage(db: D1Database, secret: string) {
  const auditStatement = (entry: AuditEntry, condition = "1", values: (string | number | null)[] = []): D1PreparedStatement => db.prepare(`INSERT INTO audit(id,tenant_id,actor_id,actor_kind,initiator_id,action,resource_id,outcome,trace_id,operation_id,run_id,details,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${condition}`).bind(entry.id, entry.tenantId, entry.actorId, entry.actorKind, entry.initiatorId, entry.action, entry.resourceId, entry.outcome, entry.traceId, entry.operationId, entry.runId ?? null, JSON.stringify(entry.details), entry.createdAt, ...values);
  const auditContext = (actorId: string, actorKind: InvocationContext["actorKind"], tenantId = "_system", trace?: TraceContext): InvocationContext => ({ tenantId, actorId, actorKind, initiatorId: actorId, roles: [], membershipRevision: 0, traceId: trace?.traceId ?? crypto.randomUUID().replaceAll("-", ""), spanId: trace?.spanId ?? crypto.randomUUID().replaceAll("-", "").slice(0, 16), operationId: crypto.randomUUID() });
  const sessionId = async (request: Request): Promise<string | null> => {
    const token = /(?:^|;\s*)pub_session=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1];
    if (!token || !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(token)) return null;
    const [id, signed] = token.split(".") as [string, string];
    return await equal(signed, await signature(id, secret)) ? await hash(id) : null;
  };
  const consumeAttempt = async (key: string, limit: number) => {
    const now = Date.now();
    const attempt = await db.prepare("INSERT INTO auth_attempts(key,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN auth_attempts.expires_at<=? THEN 1 ELSE auth_attempts.attempts+1 END,expires_at=CASE WHEN auth_attempts.expires_at<=? THEN excluded.expires_at ELSE auth_attempts.expires_at END RETURNING attempts").bind(key, now + 5 * 60_000, now, now).first<{ attempts: number }>();
    if (!attempt || attempt.attempts > limit) throw new DomainError("RATE_LIMITED", "Too many sign-in attempts; try again later", 429);
  };
  const session = async (user: SessionUser, trace: TraceContext | undefined, method: string, condition = "1", values: (string | number | null)[] = []) => {
    const id = random(), now = new Date().toISOString();
    return { user, token: `${id}.${await signature(id, secret)}`, statements: [
      db.prepare(`INSERT INTO sessions(id,user_id,expires_at,created_at) SELECT ?,?,?,? WHERE ${condition}`).bind(await hash(id), user.id, new Date(Date.now() + 8 * 60 * 60_000).toISOString(), now, ...values),
      auditStatement(createAudit(auditContext(user.id, "human", "_system", trace), "identity.login", user.id, "allowed", { method }), condition, values),
    ] };
  };
  return { auditStatement, auditContext, sessionId, consumeAttempt, session };
}
