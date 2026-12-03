import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Artifacts, Compiler, Management, RenderedPages, Store, type Approval, type Distribution, type ManagementApi, type RecordGuard } from "@zako.tv/control-protocol";
import type { CellDefinition, CellRelease, Composition, CompositionSnapshot, Publication, RecordEnvelope, RecordKind } from "@zako.tv/frontend-protocol";
import { DomainError, domainError, type Action, type InvocationContext, type Membership } from "@zako.tv/identity-protocol";
import { canonicalJson, releaseDigest, snapshotDigest, validateComposition } from "@zako.tv/composition";
import { allowed, createAudit, identifier, validateContext } from "@zako.tv/security";

export const ManagementLive = (distribution: Distribution) => Layer.effect(Management, Effect.gen(function* () {
  const store = yield* Store;
  const artifacts = yield* Artifacts;
  const compiler = yield* Compiler;
  const rendering = yield* RenderedPages;
  const config = structuredClone(distribution);

  const tenantFor = (tenantId: string) => {
    const tenant = config.tenants.find((tenant) => tenant.id === tenantId);
    if (!tenant) throw new DomainError("NOT_FOUND", "The tenant is unavailable", 404);
    return tenant;
  };

  const envelope = <T>(record: RecordEnvelope<T>, tenantId: string, kind: RecordKind, id?: string): RecordEnvelope<T> => {
    if (record.tenantId !== tenantId || record.kind !== kind || (id !== undefined && record.id !== id) || !Number.isSafeInteger(record.revision) || record.revision < 1) {
      throw new DomainError("INTEGRITY_ERROR", "A stored record failed its ownership checks", 409);
    }
    return record;
  };

  const get = async <T>(tenantId: string, kind: RecordKind, id: string): Promise<RecordEnvelope<T>> => {
    identifier(id);
    const record = await store.get<T>(tenantId, kind, id);
    if (!record) throw new DomainError("NOT_FOUND", "The requested record is unavailable", 404);
    return envelope(record, tenantId, kind, id);
  };

  const list = async <T>(context: InvocationContext, kind: RecordKind) => (await store.list<T>(context.tenantId, kind)).map((record) => envelope(record, context.tenantId, kind));
  const membershipGuard = (context: InvocationContext): RecordGuard => ({ kind: "membership", id: context.initiatorId, revision: context.membershipRevision });
  const guard = <T>(record: RecordEnvelope<T>): RecordGuard => ({ kind: record.kind, id: record.id, revision: record.revision });

  const member = async (tenantId: string, userId: string): Promise<RecordEnvelope<Membership>> => {
    identifier(userId, "Initiator ID");
    const candidate = await store.get<Membership>(tenantId, "membership", userId);
    if (!candidate) throw new DomainError("FORBIDDEN", "An active tenant membership is required", 403);
    const record = envelope(candidate, tenantId, "membership", userId);
    if (!record.value.active || record.value.userId !== userId || !Array.isArray(record.value.roles) || record.value.roles.some((role) => !["author", "reviewer", "admin", "viewer"].includes(role))) {
      throw new DomainError("FORBIDDEN", "An active tenant membership is required", 403);
    }
    return record;
  };

  const execute = <T>(context: InvocationContext, permission: Action, resourceId: string, run: (effective: InvocationContext) => Promise<T>, action: string = permission): Effect.Effect<T, DomainError> => Effect.tryPromise({
    try: async () => {
      validateContext(context);
      tenantFor(context.tenantId);
      try {
        const membership = await member(context.tenantId, context.initiatorId);
        if (membership.revision !== context.membershipRevision) throw new DomainError("MEMBERSHIP_CHANGED", "Membership changed; authenticate again before retrying", 403);
        const effective = { ...context, roles: [...membership.value.roles] };
        if (!allowed(effective, permission)) throw new DomainError("FORBIDDEN", "This action is not permitted", 403);
        return await run(effective);
      } catch (error) {
        const failure = domainError(error);
        try {
          await store.audit(createAudit(context, action, typeof resourceId === "string" ? resourceId : "invalid", failure.status === 401 || failure.status === 403 ? "denied" : "failed", { code: failure.code }));
        } catch {
          throw new DomainError("AUDIT_UNAVAILABLE", "The operation failed and its audit evidence could not be persisted", 503);
        }
        throw failure;
      }
    }, catch: domainError,
  });

  const commit = <T>(context: InvocationContext, kind: RecordKind, id: string, value: T, expectedRevision: number | null, action: string, guards: RecordGuard[] = [], details: Record<string, unknown> = {}) => {
    const allGuards = new Map<string, RecordGuard>();
    for (const entry of [membershipGuard(context), ...guards]) {
      const key = `${entry.kind}:${entry.id}`;
      const previous = allGuards.get(key);
      if (previous && previous.revision !== entry.revision) throw new DomainError("CONFLICT", "A dependency changed during the operation", 409);
      allGuards.set(key, entry);
    }
    return store.commit({ tenantId: context.tenantId, kind, id, value: structuredClone(value), expectedRevision,
      guards: [...allGuards.values()], audit: createAudit(context, action, id, "allowed", details) });
  };

  const snapshot = async (context: InvocationContext, id: string): Promise<RecordEnvelope<CompositionSnapshot>> => {
    const record = await get<CompositionSnapshot>(context.tenantId, "snapshot", id);
    const value = record.value;
    if (value.tenantId !== context.tenantId || value.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(value.digest) || value.digest !== await snapshotDigest(value) || Object.values(value.pages).some((page) => page.releaseDigest !== value.digest || page.tenant.id !== context.tenantId)) {
      throw new DomainError("INTEGRITY_ERROR", "The snapshot failed its integrity checks", 409);
    }
    const artifact = await artifacts.get(context.tenantId, value.digest);
    if (artifact !== canonicalJson(value)) throw new DomainError("INTEGRITY_ERROR", "The immutable snapshot artifact is missing or has changed", 409);
    await rendering.verify(value);
    return record;
  };

  const currentPublication = async (context: InvocationContext) => {
    const current = await store.get<Publication>(context.tenantId, "publication", "active");
    return current ? envelope(current, context.tenantId, "publication", "active") : null;
  };

  const requireRevision = (value: number | null, allowNull = false) => {
    if (value === null && allowNull) return;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new DomainError("INVALID_INPUT", "An explicit positive record revision is required");
  };

  const management: ManagementApi = {
    cells: (context) => execute(context, "cell.read", "cells", (effective) => list<CellDefinition>(effective, "cell")),
    createCell: (context, input) => execute(context, "cell.write", "cells", async (effective) => {
      compiler.validateCell(input, tenantFor(effective.tenantId));
      return commit(effective, "cell", crypto.randomUUID(), input, null, "cell.create", [], { kind: input.kind });
    }, "cell.create"),
    updateCell: (context, id, revision, input) => execute(context, "cell.write", id, async (effective) => {
      requireRevision(revision);
      await get<CellDefinition>(effective.tenantId, "cell", id);
      compiler.validateCell(input, tenantFor(effective.tenantId));
      return commit(effective, "cell", id, input, revision, "cell.update");
    }, "cell.update"),
    release: (context, cellId) => execute(context, "release.create", cellId, async (effective) => {
      const cell = await get<CellDefinition>(effective.tenantId, "cell", cellId);
      compiler.validateCell(cell.value, tenantFor(effective.tenantId));
      const value: CellRelease = { cellId, definitionRevision: cell.revision, definition: structuredClone(cell.value),
        digest: "", createdBy: effective.initiatorId, createdAt: new Date().toISOString() };
      value.digest = await releaseDigest(effective.tenantId, value);
      return commit(effective, "release", crypto.randomUUID(), value, null, "release.create", [guard(cell)], { cellId, digest: value.digest });
    }),
    releases: (context) => execute(context, "cell.read", "releases", (effective) => list<CellRelease>(effective, "release")),
    compositions: (context) => execute(context, "cell.read", "compositions", (effective) => list<Composition>(effective, "composition")),
    compose: (context, input) => execute(context, "composition.write", "compositions", async (effective) => {
      const definition = structuredClone(input);
      validateComposition(definition, tenantFor(effective.tenantId), config);
      const releases = await Promise.all([...new Set(definition.instances.map((instance) => instance.releaseId))].map((id) => get<CellRelease>(effective.tenantId, "release", id)));
      for (const release of releases) {
        compiler.validateCell(release.value.definition, tenantFor(effective.tenantId));
        if (release.value.digest !== await releaseDigest(effective.tenantId, release.value)) throw new DomainError("INTEGRITY_ERROR", "A referenced release is invalid", 409);
      }
      return commit(effective, "composition", crypto.randomUUID(), { ...definition, createdBy: effective.initiatorId }, null, "composition.create", releases.map(guard));
    }, "composition.create"),
    compile: (context, id) => execute(context, "composition.write", id, async (effective) => {
      const composition = await get<Composition>(effective.tenantId, "composition", id);
      const releases = await Promise.all([...new Set(composition.value.instances.map((instance) => instance.releaseId))].map((releaseId) => get<CellRelease>(effective.tenantId, "release", releaseId)));
      const value = await compiler.compile(effective, composition, releases, tenantFor(effective.tenantId));
      const existing = await store.get<CompositionSnapshot>(effective.tenantId, "snapshot", value.digest);
      if (existing) {
        const resolved = await snapshot(effective, value.digest);
        const { rendering: _rendering, ...original } = resolved.value;
        if (canonicalJson(original) !== canonicalJson(value)) throw new DomainError("INTEGRITY_ERROR", "A snapshot digest is already bound to different content", 409);
        await store.audit(createAudit(effective, "composition.compile", resolved.id, "allowed", { digest: value.digest, reused: true }));
        return resolved;
      }
      value.rendering = await rendering.prepare(value);
      if (!value.rendering || !/^[a-f0-9]{64}$/.test(value.rendering.bundleDigest) || !/^[a-f0-9]{64}$/.test(value.rendering.runtimeDigest)) throw new DomainError("INTEGRITY_ERROR", "The rendered snapshot attestation is invalid", 409);
      await rendering.verify(value);
      await artifacts.put(effective.tenantId, value.digest, canonicalJson(value));
      return commit(effective, "snapshot", value.digest, value, null, "composition.compile", [guard(composition), ...releases.map(guard)], { compositionId: id, digest: value.digest, ...value.rendering });
    }, "composition.compile"),
    snapshots: (context) => execute(context, "cell.read", "snapshots", (effective) => list<CompositionSnapshot>(effective, "snapshot")),
    approve: (context, snapshotId) => execute(context, "publication.approve", snapshotId, async (effective) => {
      const target = await snapshot(effective, snapshotId);
      if (target.value.createdBy === effective.initiatorId) throw new DomainError("SELF_APPROVAL", "The author cannot approve their own snapshot", 403);
      const value: Approval = { snapshotId, digest: target.value.digest, approvedBy: effective.initiatorId, approvedAt: new Date().toISOString() };
      return commit(effective, "approval", snapshotId, value, null, "publication.approve", [guard(target)], { digest: value.digest });
    }),
    publish: (context, snapshotId, expectedRevision) => execute(context, "publication.publish", snapshotId, async (effective) => {
      requireRevision(expectedRevision, true);
      const target = await snapshot(effective, snapshotId);
      const candidate = await store.get<Approval>(effective.tenantId, "approval", snapshotId);
      if (!candidate) throw new DomainError("APPROVAL_REQUIRED", "The exact snapshot requires independent approval", 403);
      const approval = envelope(candidate, effective.tenantId, "approval", snapshotId);
      if (approval.value.snapshotId !== snapshotId || approval.value.digest !== target.value.digest || approval.value.approvedBy === target.value.createdBy) {
        throw new DomainError("APPROVAL_REQUIRED", "The exact snapshot requires independent approval", 403);
      }
      const approver = await member(effective.tenantId, approval.value.approvedBy);
      if (!approver.value.roles.some((role) => role === "reviewer" || role === "admin")) throw new DomainError("APPROVAL_REVOKED", "The approver no longer has approval authority", 403);
      const current = await currentPublication(effective);
      if (!current && expectedRevision !== null) throw new DomainError("CONFLICT", "There is no publication with the supplied revision", 409);
      const value: Publication = { snapshotId, digest: target.value.digest,
        previousSnapshotId: current?.value.snapshotId === snapshotId ? current.value.previousSnapshotId : current?.value.snapshotId ?? null,
        publishedBy: effective.initiatorId, publishedAt: new Date().toISOString() };
      return commit(effective, "publication", "active", value, expectedRevision, "publication.publish", [guard(target), guard(approval), guard(approver), ...(current ? [guard(current)] : [])], { snapshotId, digest: value.digest });
    }),
    rollback: (context, expectedRevision) => execute(context, "publication.rollback", "active", async (effective) => {
      requireRevision(expectedRevision);
      const current = await currentPublication(effective);
      if (!current?.value.previousSnapshotId) throw new DomainError("NO_ROLLBACK", "There is no previous published snapshot", 409);
      const target = await snapshot(effective, current.value.previousSnapshotId);
      const value: Publication = { snapshotId: target.id, digest: target.value.digest, previousSnapshotId: current.value.snapshotId,
        publishedBy: effective.initiatorId, publishedAt: new Date().toISOString() };
      return commit(effective, "publication", "active", value, expectedRevision, "publication.rollback", [guard(target), guard(current)], { snapshotId: target.id, digest: value.digest });
    }),
    publication: (context) => execute(context, "cell.read", "active", currentPublication),
    audits: (context) => execute(context, "audit.read", "audits", async (effective) => {
      const entries = await store.audits(effective.tenantId, 100);
      if (entries.some((entry) => entry.tenantId !== effective.tenantId)) throw new DomainError("INTEGRITY_ERROR", "Audit records crossed a tenant boundary", 409);
      return entries;
    }),
  };
  return management;
}));
