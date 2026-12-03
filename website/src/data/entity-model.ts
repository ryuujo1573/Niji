import { aspects } from './architecture';
import { aspectFlows } from './aspect-flows';

export type AspectId = typeof aspects[number]['id'];
export type EntityType = 'actor' | 'tenant' | 'membership' | 'request' | 'response' | 'page' | 'revision' | 'locale' | 'catalog-version' | 'release' | 'rendered-document' | 'cache-lookup' | 'cache-entry' | 'trace' | 'span' | 'span-export' | 'trace-view' | 'change' | 'policy-decision' | 'approval' | 'commit' | 'audit-event' | 'access-context' | 'page-view' | 'service' | 'service-instance' | 'workload' | 'discovery-session' | 'registration' | 'discovery-query' | 'discovery-result' | 'rpc-call' | 'rpc-request' | 'rpc-reply';
export type EntityRecord = { readonly id: string; readonly type: EntityType; readonly fields: Readonly<Record<string, string>> };
export type EntityRef = { readonly id: string; readonly type: EntityType };
export type EntityOperationKind = 'receive' | 'resolve' | 'read' | 'validate' | 'derive' | 'copy' | 'emit' | 'approve' | 'persist' | 'respond' | 'register' | 'discover' | 'call';
export type EntityOperation = { readonly id: string; readonly kind: EntityOperationKind; readonly inputs: readonly EntityRef[]; readonly outputs: readonly EntityRef[]; readonly primaryInput: EntityRef; readonly primaryOutput: EntityRef; readonly relation: string; readonly context: Readonly<Record<string, string>> };
type Cardinality = { readonly min: number; readonly max: number | null };
type RelationType = { readonly from: EntityType; readonly to: EntityType; readonly outgoing: Cardinality; readonly incoming: Cardinality };
const one = { min: 1, max: 1 }, many = { min: 0, max: null }, some = { min: 1, max: null }, optional = { min: 0, max: 1 };
const relationType = (from: EntityType, to: EntityType, outgoing: Cardinality = one, incoming: Cardinality = many): RelationType => ({ from, to, outgoing, incoming });

export const entityRelationTypes = {
  'membership-actor': relationType('membership', 'actor'),
  'membership-tenant': relationType('membership', 'tenant'),
  'page-tenant': relationType('page', 'tenant'),
  'revision-page': relationType('revision', 'page'),
  'revision-previous': relationType('revision', 'revision', optional),
  'revision-locale': relationType('revision', 'locale', optional),
  'catalog-locale': relationType('catalog-version', 'locale'),
  'release-catalog': relationType('release', 'catalog-version', some),
  'document-revision': relationType('rendered-document', 'revision', some),
  'document-catalog': relationType('rendered-document', 'catalog-version', many),
  'document-tenant': relationType('rendered-document', 'tenant'),
  'cache-document': relationType('cache-entry', 'rendered-document'),
  'response-request': relationType('response', 'request', one, optional),
  'trace-span': relationType('trace', 'span', some, one),
  'span-parent': relationType('span', 'span', optional),
  'export-span': relationType('span-export', 'span', some),
  'view-export': relationType('trace-view', 'span-export', some),
  'change-page': relationType('change', 'page'),
  'change-revision': relationType('change', 'revision'),
  'change-requester': relationType('change', 'actor'),
  'decision-change': relationType('policy-decision', 'change'),
  'approval-change': relationType('approval', 'change'),
  'approval-revision': relationType('approval', 'revision'),
  'approval-actor': relationType('approval', 'actor'),
  'commit-change': relationType('commit', 'change', one, optional),
  'commit-revision': relationType('commit', 'revision', one, optional),
  'commit-decision': relationType('commit', 'policy-decision'),
  'commit-approval': relationType('commit', 'approval'),
  'audit-commit': relationType('audit-event', 'commit', one, some),
  'audit-actor': relationType('audit-event', 'actor'),
  'context-membership': relationType('access-context', 'membership'),
  'context-tenant': relationType('access-context', 'tenant'),
  'context-actor': relationType('access-context', 'actor'),
  'page-view-page': relationType('page-view', 'page'),
  'page-view-revision': relationType('page-view', 'revision'),
  'instance-service': relationType('service-instance', 'service'),
  'instance-workload': relationType('service-instance', 'workload'),
  'registration-instance': relationType('registration', 'service-instance'),
  'registration-session': relationType('registration', 'discovery-session'),
  'query-service': relationType('discovery-query', 'service'),
  'discovery-query': relationType('discovery-result', 'discovery-query'),
  'discovery-registration': relationType('discovery-result', 'registration', many),
  'call-instance': relationType('rpc-call', 'service-instance'),
  'call-caller': relationType('rpc-call', 'actor'),
  'request-call': relationType('rpc-request', 'rpc-call', one, one),
  'reply-call': relationType('rpc-reply', 'rpc-call', one, optional),
  'rpc-request-page': relationType('rpc-request', 'page'),
  'rpc-reply-revision': relationType('rpc-reply', 'revision'),
} as const;
export type EntityRelationKind = keyof typeof entityRelationTypes;
export type EntityRelation = { readonly id: string; readonly kind: EntityRelationKind; readonly from: EntityRef; readonly to: EntityRef };

const record = (id: string, type: EntityType, fields: Record<string, string>): EntityRecord => ({ id, type, fields });
const records: EntityRecord[] = [
  record('editor-7', 'actor', { actor: 'editor-7', kind: 'human', subject: 'OIDC subject editor-7' }),
  record('reviewer-8', 'actor', { actor: 'reviewer-8', kind: 'human', responsibility: 'review this change' }),
  record('experience-bff', 'actor', { actor: 'experience-bff', kind: 'service', identity: 'authenticated server client' }),
  record('acme', 'tenant', { tenant: 'acme', host: 'acme.example', isolation: 'shared store, scoped keys' }),
  record('membership-7-acme', 'membership', { actor: 'editor-7', tenant: 'acme', status: 'verified' }),
  record('page-17', 'page', { record: 'page-17', tenant: 'acme', rowId: '17' }),
  record('guide', 'page', { record: 'guide', tenant: 'acme', path: '/guide' }),
  record('page@42', 'revision', { revision: 'page@42', record: 'page-17', tenant: 'acme' }),
  record('page@43', 'revision', { revision: 'page@43', record: 'page-17', tenant: 'acme' }),
  record('guide@42', 'revision', { revision: 'guide@42', record: 'guide', locale: 'ja-JP', tenant: 'acme' }),
  record('ja-JP', 'locale', { locale: 'ja-JP', direction: 'ltr', fallback: 'ja → en' }),
  record('ui-ja@17', 'catalog-version', { catalog: 'ui-ja@17', locale: 'ja-JP', immutable: 'version 17' }),
  record('web@42', 'release', { release: 'web@42', catalog: 'ui-ja@17', owner: 'document renderer' }),
  record('request-locale-017', 'request', { path: '/ja-JP/guide', locale: 'ja-JP', tenant: 'acme' }),
  record('lookup-ja-guide-017', 'cache-lookup', { cacheKey: 'acme | ja-JP | /guide', cache: 'MISS', scope: 'public variant' }),
  record('document-ja-042', 'rendered-document', { locale: 'ja-JP', contentRevision: 'guide@42', catalog: 'ui-ja@17', tenant: 'acme' }),
  record('cache-ja-guide-042', 'cache-entry', { cacheKey: 'acme | ja-JP | /guide', source: 'document-ja-042', eligibility: 'explicitly public' }),
  record('request-observe-042', 'request', { method: 'POST', path: '/publish', tenant: 'acme' }),
  record('response-observe-042', 'response', { request: 'request-observe-042', status: '202 accepted', trace: '7b2e…a901' }),
  record('7b2e…a901', 'trace', { trace: '7b2e…a901', root: 'edge-01', scope: 'one illustrated interaction' }),
  ...['edge-01', 'cdn-02', 'entry-03', 'ux-04', 'publish-05', 'store-06'].map((id, index, ids) => record(id, 'span', { span: id, trace: '7b2e…a901', parent: ids[index - 1] ?? 'none', emitter: ['edge', 'cdn', 'gateway', 'experience-bff', 'content-service', 'storage-client'][index] })),
  ...['edge-01', 'cdn-02', 'entry-03', 'ux-04', 'publish-05', 'store-06'].map(id => record(`export-${id}`, 'span-export', { span: id, trace: '7b2e…a901', delivery: 'independent completed-span export' })),
  record('trace-view-006', 'trace-view', { trace: '7b2e…a901', spans: '6 linked span records', owner: 'telemetry collector' }),
  record('change-042', 'change', { revision: 'page@42', action: 'publish', digest: 'digest:d42', record: 'page-17', tenant: 'acme', actor: 'editor-7' }),
  record('decision-041', 'policy-decision', { decision: 'approval required', change: 'change-042', revision: 'page@42', digest: 'digest:d42', action: 'publish', tenant: 'acme' }),
  record('decision-042', 'policy-decision', { decision: 'allow after recheck', change: 'change-042', revision: 'page@42', digest: 'digest:d42', action: 'publish', tenant: 'acme' }),
  record('approval-042', 'approval', { change: 'change-042', revision: 'page@42', digest: 'digest:d42', action: 'publish', tenant: 'acme', approver: 'reviewer-8' }),
  record('commit-043', 'commit', { change: 'change-042', revision: 'page@43', outcome: 'published', expectedRevision: 'page@42', decision: 'decision-042', approval: 'approval-042', audit: 'audit-043', tenant: 'acme' }),
  record('audit-043', 'audit-event', { change: 'change-042', revision: 'page@43', actor: 'editor-7', decision: 'decision-042', approval: 'approval-042', digest: 'digest:d42', tenant: 'acme' }),
  record('request-tenant-017', 'request', { host: 'acme.example', record: 'page-17', tenantCandidate: 'acme' }),
  record('context-7-acme-017', 'access-context', { tenant: 'acme', actor: 'editor-7', membership: 'membership-7-acme' }),
  record('page-view-017', 'page-view', { record: 'page-17', revision: 'page@42', tenant: 'acme' }),
  record('Content.v1', 'service', { service: 'Content.v1', method: 'Content.v1.GetPage', mode: 'unary RPC example' }),
  record('content@42', 'workload', { workload: 'content@42', owner: 'Content service', work: 'read page-17' }),
  record('content-a@42', 'service-instance', { instance: 'content-a@42', service: 'Content.v1', endpoint: 'content-a:7443' }),
  record('zk-session-42', 'discovery-session', { session: 'zk-session-42', owner: 'content-a@42', lifetime: 'session-bound registration' }),
  record('registration-content-a-42', 'registration', { service: 'Content.v1', endpoint: 'content-a:7443', session: 'zk-session-42' }),
  record('lookup-content-017', 'discovery-query', { service: 'Content.v1', caller: 'experience-bff', plane: 'discovery' }),
  record('discovery-content-017', 'discovery-result', { service: 'Content.v1', endpoint: 'content-a:7443', registration: 'registration-content-a-42' }),
  record('call-017', 'rpc-call', { method: 'Content.v1.GetPage', endpoint: 'content-a:7443', deadline: '350 ms', caller: 'experience-bff', tenant: 'acme' }),
  record('GetPageRequest-017', 'rpc-request', { call: 'call-017', tenant: 'acme', record: 'page-17' }),
  record('PageReply-017', 'rpc-reply', { call: 'call-017', revision: 'page@42', status: 'OK', tenant: 'acme', record: 'page-17' }),
];

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value;
}
export const entityRecords: Readonly<Record<string, EntityRecord>> = freeze(Object.fromEntries(records.map(value => [value.id, value])));
if (Object.keys(entityRecords).length !== records.length) throw new Error('Duplicate example entity identity');
const ref = (id: string): EntityRef => {
  const value = entityRecords[id]; if (!value) throw new Error(`Unknown example entity: ${id}`);
  return { id, type: value.type };
};
const edge = (kind: EntityRelationKind, from: string, to: string): EntityRelation => ({ id: `${kind}:${from}:${to}`, kind, from: ref(from), to: ref(to) });

export const entityRelations: readonly EntityRelation[] = freeze([
  edge('membership-actor', 'membership-7-acme', 'editor-7'), edge('membership-tenant', 'membership-7-acme', 'acme'),
  ...['page-17', 'guide'].map(id => edge('page-tenant', id, 'acme')),
  ...['page@42', 'page@43'].map(id => edge('revision-page', id, 'page-17')), edge('revision-page', 'guide@42', 'guide'), edge('revision-previous', 'page@43', 'page@42'),
  edge('revision-locale', 'guide@42', 'ja-JP'), edge('catalog-locale', 'ui-ja@17', 'ja-JP'), edge('release-catalog', 'web@42', 'ui-ja@17'),
  edge('document-revision', 'document-ja-042', 'guide@42'), edge('document-catalog', 'document-ja-042', 'ui-ja@17'), edge('document-tenant', 'document-ja-042', 'acme'), edge('cache-document', 'cache-ja-guide-042', 'document-ja-042'),
  edge('response-request', 'response-observe-042', 'request-observe-042'),
  ...['edge-01', 'cdn-02', 'entry-03', 'ux-04', 'publish-05', 'store-06'].flatMap((id, index, ids) => [edge('trace-span', '7b2e…a901', id), edge('export-span', `export-${id}`, id), edge('view-export', 'trace-view-006', `export-${id}`), ...(index ? [edge('span-parent', id, ids[index - 1])] : [])]),
  edge('change-page', 'change-042', 'page-17'), edge('change-revision', 'change-042', 'page@42'), edge('change-requester', 'change-042', 'editor-7'),
  edge('decision-change', 'decision-041', 'change-042'), edge('decision-change', 'decision-042', 'change-042'), edge('approval-change', 'approval-042', 'change-042'), edge('approval-revision', 'approval-042', 'page@42'), edge('approval-actor', 'approval-042', 'reviewer-8'),
  edge('commit-change', 'commit-043', 'change-042'), edge('commit-revision', 'commit-043', 'page@43'), edge('commit-decision', 'commit-043', 'decision-042'), edge('commit-approval', 'commit-043', 'approval-042'), edge('audit-commit', 'audit-043', 'commit-043'), edge('audit-actor', 'audit-043', 'editor-7'),
  edge('context-membership', 'context-7-acme-017', 'membership-7-acme'), edge('context-tenant', 'context-7-acme-017', 'acme'), edge('context-actor', 'context-7-acme-017', 'editor-7'), edge('page-view-page', 'page-view-017', 'page-17'), edge('page-view-revision', 'page-view-017', 'page@42'),
  edge('instance-service', 'content-a@42', 'Content.v1'), edge('instance-workload', 'content-a@42', 'content@42'), edge('registration-instance', 'registration-content-a-42', 'content-a@42'), edge('registration-session', 'registration-content-a-42', 'zk-session-42'),
  edge('query-service', 'lookup-content-017', 'Content.v1'), edge('discovery-query', 'discovery-content-017', 'lookup-content-017'), edge('discovery-registration', 'discovery-content-017', 'registration-content-a-42'),
  edge('call-instance', 'call-017', 'content-a@42'), edge('call-caller', 'call-017', 'experience-bff'), edge('request-call', 'GetPageRequest-017', 'call-017'), edge('reply-call', 'PageReply-017', 'call-017'), edge('rpc-request-page', 'GetPageRequest-017', 'page-17'), edge('rpc-reply-revision', 'PageReply-017', 'page@42'),
]);

type OperationSpec = { kind: EntityOperationKind; inputs: readonly string[]; outputs: readonly string[]; primaryInput: string; primaryOutput: string; relation: string };
const op = (kind: EntityOperationKind, primaryInput: string, primaryOutput: string, relation: string, inputs: readonly string[] = [primaryInput], outputs: readonly string[] = [primaryOutput]): OperationSpec => ({ kind, inputs, outputs, primaryInput, primaryOutput, relation });
const specs: Record<AspectId, readonly OperationSpec[]> = {
  locale: [
    op('receive', 'request-locale-017', 'request-locale-017', 'The request selects locale ja-JP; the locale is a separate record.'),
    op('read', 'request-locale-017', 'lookup-ja-guide-017', 'A lookup reports MISS; it is neither the source document nor a cached copy.'),
    op('validate', 'request-locale-017', 'request-locale-017', 'The origin validates the request locale without changing its identity.'),
    op('read', 'request-locale-017', 'guide@42', 'Content revision guide@42 belongs to guide and locale ja-JP.'),
    op('read', 'web@42', 'ui-ja@17', 'Release web@42 binds catalog version ui-ja@17; neither is the document.'),
    op('derive', 'guide@42', 'document-ja-042', 'A new rendered document references its content revision and catalog.', ['guide@42', 'ui-ja@17', 'web@42']),
    op('copy', 'document-ja-042', 'document-ja-042', 'The returning document remains itself; a distinct public cache entry references it.', ['document-ja-042'], ['document-ja-042', 'cache-ja-guide-042']),
  ],
  observe: [
    op('derive', 'request-observe-042', 'edge-01', 'Trace 7b2e…a901 contains root span edge-01.', ['request-observe-042'], ['7b2e…a901', 'edge-01']),
    op('derive', 'edge-01', 'cdn-02', 'New span cdn-02 has parent edge-01; its parent record remains unchanged.'),
    op('derive', 'cdn-02', 'entry-03', 'New span entry-03 has parent cdn-02 in the same trace.'),
    op('derive', 'entry-03', 'ux-04', 'New server-work span ux-04 has parent entry-03.'),
    op('derive', 'ux-04', 'publish-05', 'New domain span publish-05 has parent ux-04.'),
    op('derive', 'publish-05', 'store-06', 'New storage span store-06 has parent publish-05; this is evidence, not a write.'),
    op('emit', 'store-06', 'trace-view-006', 'Independent emitters export completed spans; the collector joins them by trace ID.', ['edge-01', 'cdn-02', 'entry-03', 'ux-04', 'publish-05', 'store-06'], ['export-edge-01', 'export-cdn-02', 'export-entry-03', 'export-ux-04', 'export-publish-05', 'export-store-06', 'trace-view-006']),
    op('respond', 'request-observe-042', 'response-observe-042', 'A distinct response references its request; the collector view has an independent lifecycle.'),
  ],
  policy: [
    op('receive', 'change-042', 'change-042', 'Change change-042 references expected revision page@42 and digest:d42.'),
    op('validate', 'change-042', 'change-042', 'OIDC identifies actor editor-7; the change remains itself and permission is separate.', ['change-042', 'editor-7'], ['change-042', 'editor-7']),
    op('derive', 'change-042', 'change-042', 'The actor requests this exact publish change; the resource remains page-17.', ['change-042', 'editor-7']),
    op('validate', 'change-042', 'change-042', 'A distinct decision-041 requires an approval; the change record is retained.', ['change-042'], ['change-042', 'decision-041']),
    op('approve', 'change-042', 'change-042', 'Separate certificate approval-042 binds change-042, page@42, publish and digest:d42.', ['change-042', 'page@42', 'decision-041', 'reviewer-8'], ['change-042', 'approval-042']),
    op('validate', 'change-042', 'change-042', 'New decision-042 rechecks the revision and certificate; neither prior record is overwritten.', ['approval-042', 'change-042', 'page@42'], ['change-042', 'decision-042']),
    op('persist', 'change-042', 'page@43', 'One commit creates page@43 and audit-043; page@42 and approval-042 remain.', ['change-042', 'page@42', 'decision-042', 'approval-042'], ['commit-043', 'page@43', 'audit-043']),
    op('respond', 'page@43', 'page@43', 'The same committed revision returns; approval alone is not publication.', ['page@43', 'commit-043']),
  ],
  tenant: [
    op('resolve', 'request-tenant-017', 'request-tenant-017', 'The host proposes tenant acme; it does not create a membership.'),
    op('read', 'request-tenant-017', 'request-tenant-017', 'This private read bypasses shared copies; no public cache entry is created.'),
    op('validate', 'request-tenant-017', 'context-7-acme-017', 'Separate membership-7-acme joins editor-7 to acme and grounds this access context.', ['request-tenant-017', 'editor-7', 'membership-7-acme'], ['membership-7-acme', 'context-7-acme-017']),
    op('derive', 'context-7-acme-017', 'context-7-acme-017', 'The verified membership supplies scope for the visible workspace.'),
    op('validate', 'context-7-acme-017', 'page-17', 'Page page-17 belongs to tenant acme; rowId 17 is its explicit storage mapping.', ['context-7-acme-017', 'page-17']),
    op('read', 'page-17', 'page@42', 'A scoped read loads an existing revision; it creates no new page or write.', ['page-17', 'context-7-acme-017']),
    op('respond', 'page@42', 'page-view-017', 'The returned view references the same tenant-owned page and existing revision.', ['page@42', 'context-7-acme-017']),
  ],
  rpc: [
    op('register', 'content-a@42', 'registration-content-a-42', 'A session-bound registration describes one instance endpoint; it carries no RPC payload.', ['content-a@42', 'zk-session-42']),
    op('discover', 'Content.v1', 'lookup-content-017', 'The BFF creates a discovery query for the service, separate from the later call.'),
    op('read', 'registration-content-a-42', 'discovery-content-017', 'A discovery snapshot references the registration; it does not guarantee future health.', ['registration-content-a-42', 'lookup-content-017']),
    op('call', 'discovery-content-017', 'GetPageRequest-017', 'A new call and typed request target the service instance directly.', ['discovery-content-017', 'experience-bff'], ['call-017', 'GetPageRequest-017']),
    op('read', 'GetPageRequest-017', 'PageReply-017', 'GetPage reads existing page@42 and derives a distinct reply for call-017.', ['GetPageRequest-017', 'page@42', 'content@42']),
    op('respond', 'PageReply-017', 'PageReply-017', 'The same reply returns to the caller; the registry does not carry it.'),
  ],
};

export const entityOperations: Readonly<Record<AspectId, readonly EntityOperation[]>> = freeze(Object.fromEntries(aspectFlows.map(flow => [flow.id, specs[flow.id].map((operation, index) => ({ id: `${flow.id}:${index}`, kind: operation.kind, inputs: operation.inputs.map(ref), outputs: operation.outputs.map(ref), primaryInput: ref(operation.primaryInput), primaryOutput: ref(operation.primaryOutput), relation: operation.relation, context: { ...flow.steps[index].fields } }))])) as Record<AspectId, EntityOperation[]>);
freeze(entityRelationTypes);

export function entityFrame(lens: number, index: number, after: boolean): { record: EntityRecord; relation: string; fields: Record<string, string> } {
  const aspect = aspectFlows[lens], operation = aspect && entityOperations[aspect.id][index];
  if (!operation) throw new RangeError(`Unknown example operation ${lens}:${index}`);
  const entity = entityRecords[(after ? operation.primaryOutput : operation.primaryInput).id];
  const fields = after ? operation.context : Object.fromEntries(Object.entries(entity.fields).slice(0, 3));
  return { record: entity, relation: operation.relation, fields: { ...fields } };
}

export const entityModelNote = 'Illustrative ER fixtures, not a complete application schema. Step order explains related work; independent span exports and caller responses do not share a global clock. Fields beside an entity are operation context, not destructive updates to its immutable record.';
