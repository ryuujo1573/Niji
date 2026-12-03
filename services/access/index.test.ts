import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import type { StoreApi } from "@zako.tv/control-protocol";
import type { RecordEnvelope, RecordKind } from "@zako.tv/frontend-protocol";
import type { AuditEntry } from "@zako.tv/identity-protocol";
import { createAccess, traceContext, type BootstrapUser } from "./index";

const databases: Database[] = [];
afterEach(() => { for (const database of databases.splice(0)) database.close(); });
const secret = "test-session-secret-with-at-least-thirty-two-characters";
const bootstrapSecret = "test-bootstrap-secret-with-at-least-thirty-two-characters";
const users: BootstrapUser[] = [
  { id: "author", email: "author@example.test", displayName: "Author", password: "test-author-password-long-enough", memberships: [{ tenantId: "acme", roles: ["author"] }] },
  { id: "reviewer", email: "reviewer@example.test", displayName: "Reviewer", password: "test-reviewer-password-long-enough", memberships: [{ tenantId: "acme", roles: ["reviewer"] }] },
];

function fixture() {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  sqlite.exec(readFileSync(new URL("../../deploy/enterprise/schema.sql", import.meta.url), "utf8"));
  let failAudit = false;
  const evidence: AuditEntry[] = [];
  class Statement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]) { return new Statement(this.sql, values); }
    async first() { return sqlite.query(this.sql).get(...this.values) ?? null; }
    execute() {
      if (failAudit && this.sql.startsWith("INSERT INTO audit")) throw new Error("Audit unavailable");
      const result = sqlite.query(this.sql).run(...this.values);
      return { success: true, meta: { changes: result.changes } };
    }
    async run() { return this.execute(); }
  }
  const db = { prepare: (sql: string) => new Statement(sql), async batch(statements: Statement[]) { return sqlite.transaction(() => statements.map(statement => statement.execute()))(); } } as unknown as D1Database;
  const unavailable = async (): Promise<never> => { throw new Error("Unexpected Store method"); };
  const store: StoreApi = {
    async get<T>(tenant: string, kind: RecordKind, id: string): Promise<RecordEnvelope<T> | null> {
      const row = sqlite.query("SELECT * FROM records WHERE tenant_id=? AND kind=? AND id=?").get(tenant, kind, id) as { tenant_id: string; kind: RecordKind; id: string; revision: number; body: string; created_at: string; updated_at: string } | null;
      return row ? { tenantId: row.tenant_id, kind: row.kind, id: row.id, revision: row.revision, value: JSON.parse(row.body) as T, createdAt: row.created_at, updatedAt: row.updated_at } : null;
    }, list: unavailable, commit: unavailable, async audit(entry) { evidence.push(entry); }, audits: unavailable,
  };
  return { sqlite, store, evidence, access: createAccess(db, store, secret), failAudit: () => { failAudit = true; } };
}

describe("access service", () => {
  test("bootstrap persists identity grants and audit evidence in one transaction", async () => {
    const f = fixture();
    await f.access.bootstrap(bootstrapSecret, bootstrapSecret, users);
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM users").get()).toEqual({ count: 2 });
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM audit WHERE action='membership.grant' AND tenant_id='acme'").get()).toEqual({ count: 2 });
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM audit WHERE action='identity.bootstrap'").get()).toEqual({ count: 1 });
    const serialized = JSON.stringify(f.sqlite.query("SELECT details FROM audit").all());
    expect(serialized).not.toContain(users[0]!.password);
    expect(serialized).not.toContain(bootstrapSecret);
  });
  test("audit failure rolls bootstrap back completely", async () => {
    const f = fixture();
    f.failAudit();
    await expect(f.access.bootstrap(bootstrapSecret, bootstrapSecret, users)).rejects.toThrow("Audit unavailable");
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM users").get()).toEqual({ count: 0 });
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM records").get()).toEqual({ count: 0 });
  });
  test("persistent account throttling blocks password attempts until the window expires", async () => {
    const f = fixture();
    await f.access.bootstrap(bootstrapSecret, bootstrapSecret, users);
    for (let index = 0; index < 5; index++) await expect(f.access.login(users[0]!.email.toUpperCase(), "wrong-password")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(f.access.login(users[0]!.email, users[0]!.password)).rejects.toMatchObject({ code: "RATE_LIMITED", status: 429 });
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM sessions").get()).toEqual({ count: 0 });
    f.sqlite.query("UPDATE auth_attempts SET expires_at=0").run();
    const session = await f.access.login(users[0]!.email, users[0]!.password);
    expect(session.user.id).toBe("author");
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM audit WHERE action='identity.login' AND outcome='allowed'").get()).toEqual({ count: 1 });
  });
  test("session creation rolls back if its audit cannot be written", async () => {
    const f = fixture();
    await f.access.bootstrap(bootstrapSecret, bootstrapSecret, users);
    f.failAudit();
    await expect(f.access.login(users[0]!.email, users[0]!.password)).rejects.toThrow();
    expect(f.sqlite.query("SELECT COUNT(*) AS count FROM sessions").get()).toEqual({ count: 0 });
  });
  test("malformed signed cookies cannot authenticate or revoke a valid session", async () => {
    const f = fixture();
    await f.access.bootstrap(bootstrapSecret, bootstrapSecret, users);
    const session = await f.access.login(users[0]!.email, users[0]!.password);
    const request = (token: string) => new Request("https://example.test", { headers: { cookie: `pub_session=${token}` } });
    expect(await f.access.user(request(`${session.token}.extra`))).toBeNull();
    await f.access.logout(request(`${session.token.split(".")[0]}.${"0".repeat(64)}`));
    expect((await f.access.user(request(session.token)))?.id).toBe("author");
    await f.access.logout(request(session.token));
    expect(await f.access.user(request(session.token))).toBeNull();
  });
  test("membership ownership is validated before trusted roles leave access", async () => {
    const f = fixture();
    await f.access.bootstrap(bootstrapSecret, bootstrapSecret, users);
    const original = f.store.get;
    f.store.get = async <T>(tenant: string, kind: RecordKind, id: string) => {
      const membership = await original<T>(tenant, kind, id);
      return membership ? { ...membership, tenantId: "other" } : null;
    };
    await expect(f.access.context(new Request("https://example.test"), users[0]!, "acme", { traceId: "trace", spanId: "span" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.evidence[0]).toMatchObject({ tenantId: "acme", actorId: "author", action: "identity.access", outcome: "denied" });
  });
  test("invalid zero parent spans cannot join a trace", () => {
    const invalid = traceContext(new Request("https://example.test", { headers: { traceparent: `00-${"a".repeat(32)}-${"0".repeat(16)}-01` } }));
    expect(invalid.parentSpanId).toBeUndefined();
    const valid = traceContext(new Request("https://example.test", { headers: { traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01` } }));
    expect(valid.traceId).toBe("a".repeat(32));
    expect(valid.parentSpanId).toBe("b".repeat(16));
  });
});
