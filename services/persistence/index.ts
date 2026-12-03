import type { D1Database, D1PreparedStatement, R2Bucket } from "@cloudflare/workers-types";
import type { ArtifactApi, Mutation, StoreApi } from "@zako.tv/control-protocol";
import type { RecordEnvelope, RecordKind } from "@zako.tv/frontend-protocol";
import { DomainError, type AuditEntry } from "@zako.tv/identity-protocol";

interface Row {
  tenant_id: string;
  kind: RecordKind;
  id: string;
  revision: number;
  body: string;
  created_at: string;
  updated_at: string;
}
interface AuditRow {
  id: string; tenant_id: string; actor_id: string; actor_kind: AuditEntry["actorKind"];
  initiator_id: string; action: string; resource_id: string; outcome: AuditEntry["outcome"];
  trace_id: string; operation_id: string; run_id: string | null; details: string; created_at: string;
}
interface OperationRow {
  request_digest: string | null;
  response: string;
}
const envelope = <T>(row: Row): RecordEnvelope<T> => ({ id: row.id, tenantId: row.tenant_id, kind: row.kind, revision: row.revision, value: JSON.parse(row.body) as T, createdAt: row.created_at, updatedAt: row.updated_at });
const auditValues = (entry: AuditEntry): unknown[] => [entry.id, entry.tenantId, entry.actorId, entry.actorKind, entry.initiatorId, entry.action, entry.resourceId, entry.outcome, entry.traceId, entry.operationId, entry.runId ?? null, JSON.stringify(entry.details), entry.createdAt];
const auditColumns = "id,tenant_id,actor_id,actor_kind,initiator_id,action,resource_id,outcome,trace_id,operation_id,run_id,details,created_at";

export function createD1Store(db: D1Database): StoreApi {
  return {
    async get<T>(tenantId: string, kind: RecordKind, id: string) {
      const row = await db.prepare("SELECT * FROM records WHERE tenant_id=? AND kind=? AND id=?").bind(tenantId, kind, id).first<Row>();
      return row ? envelope<T>(row) : null;
    },
    async list<T>(tenantId: string, kind: RecordKind) {
      const result = await db.prepare("SELECT * FROM records WHERE tenant_id=? AND kind=? ORDER BY created_at,id LIMIT 200").bind(tenantId, kind).all<Row>();
      return result.results.map(envelope<T>);
    },
    async commit<T>(mutation: Mutation<T>) {
      const { tenantId, kind, id, expectedRevision, value, audit, guards = [] } = mutation;
      if (audit.tenantId !== tenantId) throw new DomainError("TENANT_MISMATCH", "Audit and record must belong to the same tenant", 403);
      const requestDigest = audit.details.requestDigest;
      if (requestDigest !== undefined && (typeof requestDigest !== "string" || !requestDigest)) throw new DomainError("INVALID_OPERATION", "The request digest must be a non-empty string");
      const operationKey = [tenantId, audit.initiatorId, audit.operationId, audit.action];
      const operationWhere = "tenant_id=? AND initiator_id=? AND operation_id=? AND action=?";
      const readOperation = () => db.prepare(`SELECT request_digest,response FROM operations WHERE ${operationWhere}`).bind(...operationKey).first<OperationRow>();
      const replay = (operation: OperationRow): RecordEnvelope<T> => {
        if (requestDigest !== undefined && operation.request_digest !== requestDigest) throw new DomainError("IDEMPOTENCY_CONFLICT", "This operation identifier was used for a different request", 409);
        return JSON.parse(operation.response) as RecordEnvelope<T>;
      };
      const previous = await readOperation();
      if (previous) return replay(previous);
      const now = new Date().toISOString();
      const mutationId = crypto.randomUUID();
      const revision = (expectedRevision ?? 0) + 1;
      const existing = expectedRevision === null ? null : await db.prepare("SELECT created_at FROM records WHERE tenant_id=? AND kind=? AND id=?").bind(tenantId, kind, id).first<{ created_at: string }>();
      const response: RecordEnvelope<T> = { tenantId, kind, id, revision, value, createdAt: existing?.created_at ?? now, updatedAt: now };
      const guardSql = guards.map(() => "EXISTS(SELECT 1 FROM records guard WHERE guard.tenant_id=? AND guard.kind=? AND guard.id=? AND guard.revision=?)");
      const guardValues = guards.flatMap(guard => [tenantId, guard.kind, guard.id, guard.revision]);
      const conditions = guardSql.length ? ` AND ${guardSql.join(" AND ")}` : "";
      const recordCondition = expectedRevision === null
        ? "NOT EXISTS(SELECT 1 FROM records WHERE tenant_id=? AND kind=? AND id=?)"
        : "EXISTS(SELECT 1 FROM records WHERE tenant_id=? AND kind=? AND id=? AND revision=?)";
      const recordValues = [tenantId, kind, id, ...(expectedRevision === null ? [] : [expectedRevision])];
      const claim = db.prepare(`INSERT INTO operations(tenant_id,initiator_id,operation_id,action,mutation_id,request_digest,response,created_at) SELECT ?,?,?,?,?,?,?,? WHERE ${recordCondition}${conditions} ON CONFLICT(tenant_id,initiator_id,operation_id,action) DO NOTHING`).bind(...operationKey, mutationId, requestDigest ?? null, JSON.stringify(response), now, ...recordValues, ...guardValues);
      const ownsClaim = `EXISTS(SELECT 1 FROM operations WHERE ${operationWhere} AND mutation_id=?)`;
      let statement: D1PreparedStatement;
      if (expectedRevision === null) {
        statement = db.prepare(`INSERT INTO records(tenant_id,kind,id,revision,body,mutation_id,created_at,updated_at) SELECT ?,?,?,?,?,?,?,? WHERE ${ownsClaim} AND ${recordCondition}${conditions}`).bind(tenantId, kind, id, revision, JSON.stringify(value), mutationId, now, now, ...operationKey, mutationId, ...recordValues, ...guardValues);
      } else {
        statement = db.prepare(`UPDATE records SET revision=?,body=?,mutation_id=?,updated_at=? WHERE tenant_id=? AND kind=? AND id=? AND revision=? AND ${ownsClaim}${conditions}`).bind(revision, JSON.stringify(value), mutationId, now, tenantId, kind, id, expectedRevision, ...operationKey, mutationId, ...guardValues);
      }
      const evidence = { ...audit, details: { ...audit.details, response } };
      const mutatedRecord = "EXISTS(SELECT 1 FROM records WHERE tenant_id=? AND kind=? AND id=? AND mutation_id=?)";
      const auditStatement = db.prepare(`INSERT INTO audit(${auditColumns}) SELECT ${Array(13).fill("?").join(",")} WHERE ${mutatedRecord}`).bind(...auditValues(evidence), tenantId, kind, id, mutationId);
      const cleanup = db.prepare(`DELETE FROM operations WHERE ${operationWhere} AND mutation_id=? AND NOT ${mutatedRecord}`).bind(...operationKey, mutationId, tenantId, kind, id, mutationId);
      const results = await db.batch([claim, statement, auditStatement, cleanup]);
      const committed = await readOperation();
      if (committed && (results[0].meta.changes === 0 || (results[1].meta.changes === 1 && results[2].meta.changes === 1))) return replay(committed);
      throw new DomainError("REVISION_CONFLICT", "The resource or its authorization changed; reload before retrying", 409);
    },
    async audit(entry) {
      await db.prepare(`INSERT INTO audit(${auditColumns}) VALUES(${Array(13).fill("?").join(",")}) ON CONFLICT DO NOTHING`).bind(...auditValues(entry)).run();
    },
    async audits(tenantId, limit = 50) {
      const result = await db.prepare("SELECT * FROM audit WHERE tenant_id=? ORDER BY created_at DESC,id DESC LIMIT ?").bind(tenantId, Math.min(Math.max(limit, 1), 200)).all<AuditRow>();
      return result.results.map(row => ({ id: row.id, tenantId: row.tenant_id, actorId: row.actor_id, actorKind: row.actor_kind, initiatorId: row.initiator_id, action: row.action, resourceId: row.resource_id, outcome: row.outcome, traceId: row.trace_id, operationId: row.operation_id, runId: row.run_id ?? undefined, details: JSON.parse(row.details) as Record<string, unknown>, createdAt: row.created_at }));
    },
  };
}

export function createR2Artifacts(bucket: R2Bucket): ArtifactApi {
  const key = (tenantId: string, digest: string) => {
    if (!/^[a-z][a-z0-9-]{0,62}$/.test(tenantId) || !/^(sha256:)?[a-f0-9]{64}$/.test(digest)) throw new DomainError("INVALID_ARTIFACT", "Invalid artifact reference");
    return `${tenantId}/${digest.replace("sha256:", "")}.json`;
  };
  return {
    async put(tenantId, digest, value) {
      if (new TextEncoder().encode(value).byteLength > 262144) throw new DomainError("ARTIFACT_TOO_LARGE", "The artifact exceeds the configured size limit", 413);
      const name = key(tenantId, digest);
      const previous = await bucket.get(name);
      if (previous) {
        if (await previous.text() !== value) throw new DomainError("ARTIFACT_CONFLICT", "Immutable artifact content does not match its digest", 409);
        return;
      }
      const written = await bucket.put(name, value, { onlyIf: { etagDoesNotMatch: "*" }, httpMetadata: { contentType: "application/json" } });
      if (written === null) {
        const concurrent = await bucket.get(name);
        if (!concurrent) throw new DomainError("ARTIFACT_WRITE_FAILED", "The immutable artifact could not be confirmed", 503);
        if (await concurrent.text() !== value) throw new DomainError("ARTIFACT_CONFLICT", "Immutable artifact content does not match its digest", 409);
      }
    },
    async get(tenantId, digest) {
      const result = await bucket.get(key(tenantId, digest));
      return result ? result.text() : null;
    },
  };
}
