CREATE TABLE audit_next (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('human', 'agent', 'workload')),
  initiator_id TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'failed')),
  trace_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  run_id TEXT,
  details TEXT NOT NULL CHECK (json_valid(details)),
  created_at TEXT NOT NULL
);
INSERT INTO audit_next (id, tenant_id, actor_id, actor_kind, initiator_id, action, resource_id, outcome, trace_id, operation_id, run_id, details, created_at)
SELECT id, tenant_id, actor_id, actor_kind, initiator_id, action, resource_id, outcome, trace_id, operation_id, run_id, details, created_at FROM audit;
DROP TABLE audit;
ALTER TABLE audit_next RENAME TO audit;
CREATE INDEX audit_tenant_time ON audit (tenant_id, created_at DESC);
CREATE INDEX audit_tenant_trace ON audit (tenant_id, trace_id);
