export type Role = "author" | "reviewer" | "admin" | "viewer";
export type Action = "cell.read" | "cell.write" | "release.create" | "composition.write" | "publication.approve" | "publication.publish" | "publication.rollback" | "audit.read" | "agent.run";
export interface InvocationContext {
  tenantId: string;
  actorId: string;
  actorKind: "human" | "agent" | "workload";
  initiatorId: string;
  roles: Role[];
  membershipRevision: number;
  capabilities?: Action[];
  traceId: string;
  spanId: string;
  operationId: string;
  requestDigest?: string;
  runId?: string;
}
export interface Membership {
  userId: string;
  roles: Role[];
  active: boolean;
}
export interface AuditEntry {
  id: string;
  tenantId: string;
  actorId: string;
  actorKind: InvocationContext["actorKind"];
  initiatorId: string;
  action: string;
  resourceId: string;
  outcome: "allowed" | "denied" | "failed";
  traceId: string;
  operationId: string;
  runId?: string;
  details: Record<string, unknown>;
  createdAt: string;
}
export class DomainError extends Error {
  constructor(public readonly code: string, message: string, public readonly status: number = 400) {
    super(message);
    this.name = "DomainError";
  }
}
export const domainError = (error: unknown): DomainError => error instanceof DomainError ? error : new DomainError("INTERNAL", "The operation could not be completed", 500);

export interface InvitationGrant { tenantId: string; roles: Role[]; issuerRevision?: number }
export interface RegistrationPolicy {
  mode: "invite-only";
  invitationTtlSeconds: number;
  challengeTtlSeconds: number;
  origins: string[];
  rpName: string;
  sender: string;
}
