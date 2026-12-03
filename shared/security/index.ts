import { DomainError, type Action, type AuditEntry, type InvocationContext, type Role } from "@zako.tv/identity-protocol";

const permissions: Record<Action, readonly Role[]> = {
  "cell.read": ["viewer", "author", "reviewer", "admin"],
  "cell.write": ["author", "admin"],
  "release.create": ["author", "admin"],
  "composition.write": ["author", "admin"],
  "publication.approve": ["reviewer", "admin"],
  "publication.publish": ["author", "admin"],
  "publication.rollback": ["author", "admin"],
  "audit.read": ["reviewer", "admin"],
  "agent.run": ["author", "admin"],
};

export function allowed(context: InvocationContext, action: Action): boolean {
  const roles = permissions[action];
  if (!roles || !Array.isArray(context.roles) || !context.roles.some((role) => roles.includes(role))) return false;
  if (context.actorKind !== "human" && !Array.isArray(context.capabilities)) return false;
  return context.capabilities === undefined || context.capabilities.includes(action);
}

export function validateContext(context: InvocationContext): void {
  if (!context || typeof context !== "object") throw new DomainError("UNAUTHENTICATED", "A verified invocation context is required", 401);
  for (const field of ["tenantId", "actorId", "initiatorId", "traceId", "spanId", "operationId"] as const) {
    if (typeof context[field] !== "string" || !context[field].trim() || context[field].length > 256 || /[\u0000-\u001f\u007f]/.test(context[field])) {
      throw new DomainError("UNAUTHENTICATED", "The invocation context is invalid", 401);
    }
  }
  if (!["human", "agent", "workload"].includes(context.actorKind) || !Number.isSafeInteger(context.membershipRevision) || context.membershipRevision < 1) {
    throw new DomainError("UNAUTHENTICATED", "The invocation context is invalid", 401);
  }
  if (context.actorKind === "human" && context.actorId !== context.initiatorId) throw new DomainError("UNAUTHENTICATED", "Human identity cannot impersonate another initiator", 401);
  if (context.capabilities !== undefined && (!Array.isArray(context.capabilities) || context.capabilities.some((action) => !(action in permissions)))) {
    throw new DomainError("UNAUTHENTICATED", "Delegated capabilities are invalid", 401);
  }
}

export function createAudit(context: InvocationContext, action: string, resourceId: string, outcome: AuditEntry["outcome"], details: Record<string, unknown> = {}): AuditEntry {
  return {
    id: crypto.randomUUID(), tenantId: context.tenantId, actorId: context.actorId,
    actorKind: context.actorKind, initiatorId: context.initiatorId, action, resourceId,
    outcome, traceId: context.traceId, operationId: context.operationId,
    ...(context.runId ? { runId: context.runId } : {}),
    details: { ...details, ...(context.requestDigest !== undefined ? { requestDigest: context.requestDigest } : {}) },
    createdAt: new Date().toISOString(),
  };
}

export function object(value: unknown, fields: readonly string[], label: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new DomainError("INVALID_INPUT", `${label} must be an object`);
  }
  if (Object.keys(value).some((key) => !fields.includes(key))) throw new DomainError("INVALID_INPUT", `${label} contains unsupported fields`);
}

export function text(value: unknown, label: string, maximum = 120, allowEmpty = false): asserts value is string {
  if (typeof value !== "string" || (!allowEmpty && !value.trim()) || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new DomainError("INVALID_INPUT", `${label} is invalid`);
  }
}

export function identifier(value: unknown, label = "Identifier"): asserts value is string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value)) throw new DomainError("INVALID_INPUT", `${label} is invalid`);
}
