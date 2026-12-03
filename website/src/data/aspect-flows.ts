import { aspects, layers } from './architecture';

export type LayerId = typeof layers[number]['id'];
export type PortId = 'collector' | 'iam' | 'approver' | 'registry';
export type Endpoint = LayerId | PortId;
export type FlowKind = 'request' | 'response' | 'control' | 'telemetry' | 'local';
export type FlowStep = { at: LayerId; route: Endpoint[]; kind: FlowKind; effect?: 'commit'; title: string; note: string; fields: Record<string, string> };
export type AspectFlow = { id: typeof aspects[number]['id']; entity: string; caption: string; steps: FlowStep[] };

export const ports: Record<PortId, { name: string; x: number; y: number; symbol: string }> = {
  collector: { name: 'Telemetry collector', x: 3.75, y: -1.05, symbol: 'trace' },
  iam: { name: 'Policy service', x: 3.5, y: .8, symbol: 'decision' },
  approver: { name: 'Human approval', x: 3.5, y: -1.7, symbol: 'revision' },
  registry: { name: 'ZooKeeper registry', x: 3.6, y: -3.1, symbol: 'discovery' },
};

export const aspectFlows: AspectFlow[] = [
  {
    id: 'locale', entity: 'A localized document', caption: 'One locale, resolved once and carried deliberately.',
    steps: [
      { at: 'edge', route: ['edge'], kind: 'request', title: 'A language in the address', note: 'The declared URL strategy selects a locale. Language is separate from tenant identity.', fields: { path: '/ja-JP/guide', locale: 'ja-JP', tenant: 'acme' } },
      { at: 'cdn', route: ['edge', 'cdn'], kind: 'request', title: 'A distinct public copy', note: 'Locale and host partition public variants. This example is a cache miss.', fields: { locale: 'ja-JP', cacheKey: 'acme | ja-JP | /guide', cache: 'MISS' } },
      { at: 'gateway', route: ['cdn', 'gateway'], kind: 'request', title: 'Context crosses the origin', note: 'The origin validates supported locales and forwards explicit context.', fields: { locale: 'ja-JP', fallback: 'ja → en', direction: 'ltr' } },
      { at: 'business', route: ['gateway', 'experience', 'business'], kind: 'request', title: 'Content has its own locale', note: 'The domain selects the published Japanese content revision; UI and content locales are distinct.', fields: { locale: 'ja-JP', contentLocale: 'ja-JP', contentRevision: 'guide@42' } },
      { at: 'runtime', route: ['business', 'runtime'], kind: 'control', title: 'A versioned catalog', note: 'The workload reads a release-bound catalog. Catalog delivery is configuration, not a user command.', fields: { locale: 'ja-JP', catalog: 'ui-ja@17', release: 'web@42' } },
      { at: 'experience', route: ['runtime', 'experience'], kind: 'response', title: 'Format for the reader', note: 'The document owner composes Japanese content and locale-aware date, number and direction rules.', fields: { locale: 'ja-JP', catalog: 'ui-ja@17', formattedDate: '2026年10月16日' } },
      { at: 'edge', route: ['experience', 'gateway', 'cdn', 'edge'], kind: 'response', title: 'A localized document returns', note: 'An explicitly public response returns through the proxies and can populate its own variant.', fields: { locale: 'ja-JP', cacheKey: 'acme | ja-JP | /guide', response: 'public document' } },
    ],
  },
  {
    id: 'observe', entity: 'A trace and its spans', caption: 'Related work shares context; evidence leaves through a side channel.',
    steps: [
      { at: 'edge', route: ['edge'], kind: 'request', title: 'Begin a trace', note: 'At this public boundary the example creates fresh trace context under its trust policy.', fields: { trace: '7b2e…a901', span: 'edge-01', release: 'edge@12' } },
      { at: 'cdn', route: ['edge', 'cdn'], kind: 'request', title: 'A child records the miss', note: 'The miss forwards trace context. A hit would avoid downstream application spans.', fields: { trace: '7b2e…a901', span: 'cdn-02 ← edge-01', cache: 'MISS' } },
      { at: 'gateway', route: ['cdn', 'gateway'], kind: 'request', title: 'Link the origin work', note: 'The server creates a child span, retaining the trace identifier and parent relationship.', fields: { trace: '7b2e…a901', span: 'entry-03 ← cdn-02', route: '/publish' } },
      { at: 'experience', route: ['gateway', 'experience'], kind: 'request', title: 'Name the interaction', note: 'The experience service links composition or BFF work to the incoming server span.', fields: { trace: '7b2e…a901', span: 'ux-04 ← entry-03', operation: 'publish.click' } },
      { at: 'business', route: ['experience', 'business'], kind: 'request', title: 'Measure the domain outcome', note: 'A domain span records a bounded operation and an outcome, with no raw credentials.', fields: { trace: '7b2e…a901', span: 'publish-05 ← ux-04', outcome: 'accepted' } },
      { at: 'runtime', route: ['business', 'runtime'], kind: 'request', title: 'Attach workload provenance', note: 'A persistence span carries release and workload context for the same trace.', fields: { trace: '7b2e…a901', span: 'store-06 ← publish-05', workload: 'content@42' } },
      { at: 'runtime', route: ['runtime', 'collector'], kind: 'telemetry', title: 'Correlate exported spans', note: 'Each emitter exports its completed spans independently. The collector correlates these records by trace ID; response timing is independent.', fields: { trace: '7b2e…a901', export: '6 linked spans', destination: 'collector' } },
      { at: 'business', route: ['business', 'experience', 'gateway', 'cdn', 'edge'], kind: 'response', title: 'Return the result independently', note: 'The response returns to its caller. Trace export has a separate route and lifecycle.', fields: { trace: '7b2e…a901', response: '202 accepted', telemetry: 'separate channel' } },
    ],
  },
  {
    id: 'policy', entity: 'A revision-bound change', caption: 'Identity, decision, approval and evidence remain distinct.',
    steps: [
      { at: 'edge', route: ['edge', 'cdn'], kind: 'request', title: 'Private work bypasses the cache', note: 'Edge filters the request; the CDN forwards this protected mutation without shared caching.', fields: { change: 'change-042', revision: 'page@42', cache: 'BYPASS' } },
      { at: 'gateway', route: ['cdn', 'gateway'], kind: 'request', title: 'Establish the actor', note: 'The origin validates the OIDC session. An authenticated actor still needs resource authorization.', fields: { actor: 'editor-7', revision: 'page@42', action: 'publish' } },
      { at: 'experience', route: ['gateway', 'experience'], kind: 'request', title: 'Express an intent', note: 'The interface shows a publish intent. Hiding or showing a control never grants permission.', fields: { change: 'change-042', revision: 'page@42', action: 'publish' } },
      { at: 'business', route: ['experience', 'business', 'iam'], kind: 'control', title: 'Ask policy with domain facts', note: 'The resource owner supplies ownership and sensitivity facts. This decision requires an approval.', fields: { actor: 'editor-7', revision: 'page@42', decision: 'approval required' } },
      { at: 'business', route: ['iam', 'approver'], kind: 'control', title: 'Approve this exact change', note: 'The approver reviews action, resource revision and change digest. A later edit invalidates this approval.', fields: { change: 'change-042', revision: 'page@42', approval: 'publish | digest:d42' } },
      { at: 'business', route: ['approver', 'business'], kind: 'control', title: 'Recheck before committing', note: 'The owner rechecks authorization, current revision and the approval obligation before mutation.', fields: { revision: 'page@42', approval: 'digest:d42 matched', decision: 'allow after recheck' } },
      { at: 'runtime', route: ['business', 'runtime'], kind: 'request', effect: 'commit', title: 'Commit with audit evidence', note: 'The new revision and durable evidence are recorded together by the domain persistence contract.', fields: { revision: 'page@42 → page@43', audit: 'audit-043 | decision-042', outcome: 'published' } },
      { at: 'experience', route: ['runtime', 'business', 'experience'], kind: 'response', title: 'Show the recorded outcome', note: 'The reader sees the committed outcome. An approval alone would not prove publication.', fields: { revision: 'page@43', change: 'change-042', outcome: 'published + audited' } },
    ],
  },
  {
    id: 'tenant', entity: 'A tenant-scoped record', caption: 'A scope becomes trusted, then stays with every owned resource.',
    steps: [
      { at: 'edge', route: ['edge'], kind: 'request', title: 'Resolve a host candidate', note: 'A configured host map selects a tenant candidate. Spoofable incoming tenant headers are stripped.', fields: { host: 'acme.example', tenant: 'acme', trust: 'host candidate' } },
      { at: 'cdn', route: ['edge', 'cdn'], kind: 'request', title: 'Partition public copies', note: 'Public variants are partitioned by host. This private record request bypasses the shared cache.', fields: { tenant: 'acme', publicKey: 'acme | locale | path', cache: 'private: BYPASS' } },
      { at: 'gateway', route: ['cdn', 'gateway'], kind: 'request', title: 'Verify workspace membership', note: 'The authenticated actor is authorized for this workspace. Host selection alone does not establish membership.', fields: { tenant: 'acme', actor: 'editor-7', membership: 'verified' } },
      { at: 'experience', route: ['gateway', 'experience'], kind: 'request', title: 'Scope the visible workspace', note: 'Composition, theme and browser state use the active tenant. Switching workspaces clears scoped state.', fields: { tenant: 'acme', stateKey: 'acme | page-17', theme: 'acme.brand@3' } },
      { at: 'business', route: ['experience', 'business'], kind: 'request', title: 'Check the record owner', note: 'The domain checks ownership and quota, then includes the verified tenant in its storage query.', fields: { tenant: 'acme', record: 'page-17', query: 'tenant=acme AND id=17' } },
      { at: 'runtime', route: ['business', 'runtime'], kind: 'request', title: 'Read within the partition', note: 'The workload reads the authorized record using a tenant-scoped key. This lookup does not modify the record.', fields: { tenant: 'acme', storageKey: 'acme / page-17', record: 'page-17' } },
      { at: 'experience', route: ['runtime', 'business', 'experience'], kind: 'response', title: 'Return only the scoped record', note: 'The owner returns the authorized record. A tenant is an isolation context across the system.', fields: { tenant: 'acme', record: 'page-17', response: 'private, acme only' } },
    ],
  },
  {
    id: 'rpc', entity: 'A typed service call', caption: 'Discover an endpoint, call it, then return a typed result.',
    steps: [
      { at: 'runtime', route: ['runtime', 'registry'], kind: 'control', title: 'Publish service availability', note: 'In this example a workload registers its endpoint with ZooKeeper. That is a coordination path.', fields: { service: 'Content.v1', endpoint: 'content-a:7443', plane: 'discovery' } },
      { at: 'experience', route: ['experience', 'registry'], kind: 'control', title: 'Discover from a server client', note: 'An Experience BFF resolves an endpoint. Public browser code does not access this internal registry.', fields: { service: 'Content.v1', caller: 'experience-bff', plane: 'discovery' } },
      { at: 'experience', route: ['registry', 'experience'], kind: 'control', title: 'An address returns', note: 'The registry returns availability information. It does not carry the following gRPC payload.', fields: { service: 'Content.v1', endpoint: 'content-a:7443', plane: 'discovery result' } },
      { at: 'business', route: ['experience', 'business'], kind: 'request', title: 'Make the typed call directly', note: 'The authenticated server client calls GetPage with a deadline and cancellation context.', fields: { method: 'Content.v1.GetPage', request: 'acme / page-17', deadline: '350 ms' } },
      { at: 'runtime', route: ['business', 'runtime'], kind: 'local', title: 'Execute inside the workload', note: 'The service owns validation and tenant authorization. Runtime hosts this work; it is not another required RPC hop.', fields: { method: 'Content.v1.GetPage', workload: 'content@42', scope: 'tenant: acme' } },
      { at: 'experience', route: ['business', 'experience'], kind: 'response', title: 'A typed reply returns', note: 'The caller receives PageReply or a defined status. Retries depend on method semantics and remaining deadline.', fields: { method: 'Content.v1.GetPage', reply: 'PageReply { revision: 42 }', status: 'OK' } },
    ],
  },
];

export const endpointName = (id: Endpoint) => layers.find(layer => layer.id === id)?.name ?? ports[id as PortId].name;
