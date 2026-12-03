import { describe, expect, test } from "bun:test";
import type { InvocationContext } from "@zako.tv/identity-protocol";
import { allowed, createAudit, validateContext } from "./index";

const context: InvocationContext = { tenantId: "acme", actorId: "alice", actorKind: "human", initiatorId: "alice", roles: ["author"], membershipRevision: 1, traceId: "trace", spanId: "span", operationId: "operation" };

describe("authorization", () => {
  test("authors cannot approve and reviewers cannot mutate content", () => {
    expect(allowed(context, "publication.approve")).toBe(false);
    expect(allowed({ ...context, roles: ["reviewer"] }, "cell.write")).toBe(false);
    expect(allowed({ ...context, roles: ["reviewer"] }, "publication.approve")).toBe(true);
  });
  test("agent authority intersects delegated actions and initiator roles", () => {
    const agent = { ...context, actorId: "agent:one", actorKind: "agent" as const, capabilities: ["cell.write" as const, "publication.approve" as const] };
    expect(allowed(agent, "cell.write")).toBe(true);
    expect(allowed(agent, "release.create")).toBe(false);
    expect(allowed(agent, "publication.approve")).toBe(false);
    expect(allowed({ ...agent, capabilities: undefined }, "cell.write")).toBe(false);
  });
  test("human impersonation and invalid membership versions are rejected", () => {
    expect(() => validateContext({ ...context, initiatorId: "other" })).toThrow();
    expect(() => validateContext({ ...context, membershipRevision: 0 })).toThrow();
  });
  test("audit retains both agent and originating human identities", () => {
    const entry = createAudit({ ...context, actorId: "agent:one", actorKind: "agent", runId: "run" }, "cell.create", "cell", "allowed");
    expect(entry).toMatchObject({ actorId: "agent:one", initiatorId: "alice", tenantId: "acme", runId: "run", operationId: "operation" });
  });
  test("verified request digests override supplied audit details", () => {
    const entry = createAudit({ ...context, requestDigest: "verified-digest" }, "cell.create", "cell", "allowed", { requestDigest: "untrusted-digest", reason: "test" });
    expect(entry.details).toEqual({ requestDigest: "verified-digest", reason: "test" });
  });
});
