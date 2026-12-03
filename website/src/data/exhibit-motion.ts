import type { FlowKind, LayerId } from './aspect-flows';

export const exhibitCycleSeconds = 9.6;

export type ExhibitDirection = 'inbound' | 'outbound' | 'lateral' | 'local';
export type ExhibitOperation = 'inspect' | 'filter' | 'admit' | 'settle' | 'identify' | 'unlock' | 'cross' | 'lookup' | 'copy' | 'return' | 'receive' | 'compose' | 'present' | 'detach' | 'join' | 'commit' | 'execute' | 'persist';
export type ExhibitPhase = { id: string; title: string; operation: ExhibitOperation; direction: ExhibitDirection; kind: FlowKind; from: number; to: number };
export type ExhibitChannels = {
  entity: number;
  approach: number;
  filter: number;
  admission: number;
  reject: number;
  identity: number;
  key: number;
  door: number;
  pass: number;
  cacheLookup: number;
  cacheCopy: number;
  cacheReturn: number;
  uxFragments: number;
  uxCompose: number;
  jigsawDetach: number;
  jigsawJoin: number;
  jigsawCommit: number;
  runtimeExecute: number;
  runtimePersist: number;
};
export type ExhibitPose = { layer: LayerId; progress: number; phaseProgress: number; phase: ExhibitPhase; entity: string; readout: string; channels: ExhibitChannels; still: boolean };
export type ExhibitPart = { name: string; count: number; purpose: string };
export type ExhibitConcept = { object: string; mechanism: string; existing: readonly ExhibitPart[]; additions: readonly ExhibitPart[] };

const phases = (layer: LayerId, entries: readonly [string, ExhibitOperation, ExhibitDirection, FlowKind][]): readonly ExhibitPhase[] => entries.map(([title, operation, direction, kind], index) => ({ id: `${layer}.${operation}`, title, operation, direction, kind, from: index * 2.4, to: (index + 1) * 2.4 }));

export const exhibitPhases: Record<LayerId, readonly ExhibitPhase[]> = {
  edge: phases('edge', [
    ['Inspect the public boundary', 'inspect', 'inbound', 'request'],
    ['Turn an invalid request away', 'filter', 'lateral', 'request'],
    ['Admit the normalized request', 'admit', 'inbound', 'request'],
    ['Keep identity decisions downstream', 'settle', 'local', 'local'],
  ]),
  cdn: phases('cdn', [
    ['Match a public variant', 'lookup', 'local', 'request'],
    ['Read the nearby copy', 'copy', 'local', 'local'],
    ['Return without an origin visit', 'return', 'outbound', 'response'],
    ['Keep the stored copy in place', 'settle', 'local', 'local'],
  ]),
  gateway: phases('gateway', [
    ['Establish the actor', 'identify', 'inbound', 'request'],
    ['Unlock the origin threshold', 'unlock', 'local', 'control'],
    ['Forward explicit identity context', 'cross', 'inbound', 'request'],
    ['Leave resource decisions with owners', 'settle', 'local', 'local'],
  ]),
  experience: phases('experience', [
    ['Expose the document fragments', 'receive', 'local', 'local'],
    ['Seat fragments under one owner', 'compose', 'local', 'local'],
    ['Present a coherent surface', 'present', 'outbound', 'response'],
    ['Retain one document owner', 'settle', 'local', 'local'],
  ]),
  business: phases('business', [
    ['Expose extension contracts', 'detach', 'lateral', 'local'],
    ['Join plugins to the domain core', 'join', 'lateral', 'control'],
    ['Commit under owned invariants', 'commit', 'local', 'request'],
    ['Keep the core and its rules intact', 'settle', 'local', 'local'],
  ]),
  runtime: phases('runtime', [
    ['Receive an explicitly bound workload', 'receive', 'inbound', 'local'],
    ['Execute the owned work', 'execute', 'local', 'local'],
    ['Persist the completed result', 'persist', 'local', 'local'],
    ['Retain the durable outcome', 'settle', 'local', 'local'],
  ]),
};

const fixtures: Record<LayerId, string> = {
  edge: 'GET /guide · public request',
  cdn: 'guide@42 · public variant',
  gateway: 'editor-7 · verified actor context',
  experience: 'guide@42 · one owned document',
  business: 'change-042 · page@42 to page@43',
  runtime: 'content@42 · workload result',
};

const smooth = (from: number, to: number, value: number) => {
  const p = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return p * p * p * (p * (p * 6 - 15) + 10);
};
const held = (time: number, riseFrom: number, riseTo: number, fallFrom: number, fallTo: number) => smooth(riseFrom, riseTo, time) * (1 - smooth(fallFrom, fallTo, time));
const percent = (value: number) => `${Math.round(value * 100)}%`;

function channelsAt(layer: LayerId, time: number): ExhibitChannels {
  const channels: ExhibitChannels = { entity: held(time, .45, 1.05, 7.25, 7.8), approach: held(time, .6, 2.1, 8.7, 9.3), filter: 0, admission: 0, reject: 0, identity: 0, key: 0, door: 0, pass: 0, cacheLookup: 0, cacheCopy: 0, cacheReturn: 0, uxFragments: 0, uxCompose: 0, jigsawDetach: 0, jigsawJoin: 0, jigsawCommit: 0, runtimeExecute: 0, runtimePersist: 0 };
  switch (layer) {
    case 'edge':
      channels.filter = held(time, .8, 2.1, 8.65, 9.3);
      channels.reject = held(time, 2.6, 3.25, 3.9, 4.5);
      channels.admission = held(time, 4.85, 6.25, 7.95, 8.4);
      break;
    case 'cdn':
      channels.cacheLookup = held(time, .7, 2.05, 8.85, 9.4);
      channels.cacheCopy = held(time, 2.65, 4.15, 8.25, 8.7);
      channels.cacheReturn = held(time, 4.9, 6.65, 7.85, 8.15);
      break;
    case 'gateway':
      channels.identity = held(time, .75, 2.1, 8.7, 9.35);
      channels.key = held(time, 2.55, 3.15, 7.9, 8.4);
      channels.door = held(time, 3.35, 4.45, 8.3, 9.25);
      channels.pass = held(time, 4.85, 6.7, 7.95, 8.2);
      break;
    case 'experience':
      channels.uxFragments = held(time, .6, 2.1, 2.7, 4.35);
      channels.uxCompose = held(time, 2.7, 4.35, 8.5, 9.2);
      break;
    case 'business':
      channels.jigsawDetach = held(time, .7, 2.1, 2.8, 4.35);
      channels.jigsawJoin = held(time, 2.8, 4.35, 8.5, 9.3);
      channels.jigsawCommit = held(time, 4.9, 6.35, 7.8, 8.25);
      break;
    case 'runtime':
      channels.runtimeExecute = held(time, 2.6, 4.25, 8.65, 9.3);
      channels.runtimePersist = held(time, 4.85, 6.6, 7.85, 8.35);
      break;
  }
  return channels;
}

function readoutAt(layer: LayerId, phaseIndex: number, channels: ExhibitChannels): string {
  switch (layer) {
    case 'edge': return [
      `Boundary check ${percent(channels.filter)} · GET /guide`,
      'An invalid sibling leaves at the boundary',
      `Normalized request ${percent(channels.admission)} across`,
      'One admitted request · no identity claim',
    ][phaseIndex];
    case 'cdn': return [
      `Public variant ${percent(channels.cacheLookup)} matched`,
      `guide@42 · copied ${percent(channels.cacheCopy)}`,
      `Public reply ${percent(channels.cacheReturn)} returned`,
      'Stored copy retained · one origin visit avoided',
    ][phaseIndex];
    case 'gateway': return [
      `Actor editor-7 · identity ${percent(channels.identity)} checked`,
      `Credential matched · doorway ${percent(channels.door)} open`,
      `Actor context ${percent(channels.pass)} across`,
      'Identity forwarded · resource checks still belong to owners',
    ][phaseIndex];
    case 'experience': return [
      'Three fragments · one set of document slots',
      `Fragments ${percent(channels.uxCompose)} seated · one owner`,
      'guide@42 · one composed document',
      'One document owner · browser and server parts stay distinct',
    ][phaseIndex];
    case 'business': return [
      'Core stays fixed · two extension contracts',
      `Plugins ${percent(channels.jigsawJoin)} joined · explicit contracts`,
      `change-042 · commit ${percent(channels.jigsawCommit)}`,
      'page@43 · the domain retains its own rules',
    ][phaseIndex];
    case 'runtime': return [
      'Job content@42 · explicit execution and storage bindings',
      `Execution ${percent(channels.runtimeExecute)} complete`,
      `Persist ${percent(channels.runtimePersist)} · after execution`,
      'Stored result · execution and persistence complete',
    ][phaseIndex];
  }
}

export function exhibitAt(layer: LayerId, elapsedSeconds: number): ExhibitPose {
  const time = Number.isFinite(elapsedSeconds) && elapsedSeconds > 0 ? elapsedSeconds % exhibitCycleSeconds : 0;
  const phaseIndex = Math.min(3, Math.floor(time / 2.4));
  const phase = exhibitPhases[layer][phaseIndex];
  const channels = channelsAt(layer, time);
  return { layer, progress: time / exhibitCycleSeconds, phaseProgress: (time - phase.from) / (phase.to - phase.from), phase, entity: fixtures[layer], readout: readoutAt(layer, phaseIndex, channels), channels, still: false };
}

export function stillExhibit(layer: LayerId): ExhibitPose {
  return { ...exhibitAt(layer, 7.2), still: true };
}

export const exhibitConcepts: Record<LayerId, ExhibitConcept> = {
  edge: {
    object: 'A globe beside an inspecting shield',
    mechanism: 'The shield separates an invalid sibling before the normalized request crosses the boundary.',
    existing: [
      { name: 'Globe and coordinate bands', count: 5, purpose: 'A recognizable public world outside the boundary.' },
      { name: 'Shield and recessed face', count: 2, purpose: 'A solid protective boundary with a readable inspection face.' },
      { name: 'Request token', count: 1, purpose: 'The request being admitted.' },
      { name: 'Globe support and plinth', count: 2, purpose: 'A grounded public-world object.' },
      { name: 'Perspective contact', count: 1, purpose: 'The existing aspect route termination.' },
    ],
    additions: [
      { name: 'Shield rim', count: 1, purpose: 'The request reaches a real protective edge.' },
      { name: 'Inspection inlays', count: 3, purpose: 'Three normalized boundary checks, seated on the shield.' },
      { name: 'Request fold', count: 1, purpose: 'The traveling token reads as a request document.' },
      { name: 'Rejected sibling', count: 1, purpose: 'Filtering visibly removes traffic rather than merely decorating it.' },
      { name: 'Rejection stop', count: 1, purpose: 'The invalid sibling turns at a physical boundary.' },
      { name: 'Plinth fixings', count: 2, purpose: 'The existing support becomes a finished grounded object.' },
    ],
  },
  cdn: {
    object: 'Three nearby stores holding copies of one public document',
    mechanism: 'A matching variant exposes a copy, and that copy returns while the stored original remains in place.',
    existing: [
      { name: 'Cache bodies and lids', count: 6, purpose: 'Three recognizable nearby stores.' },
      { name: 'Cache inner and outer rims', count: 6, purpose: 'Each lid and store has its own seated rim.' },
      { name: 'Distribution orbit', count: 1, purpose: 'The stores are peers at one proxy tier.' },
      { name: 'Lookup token', count: 1, purpose: 'An incoming public-variant lookup.' },
      { name: 'Perspective contact', count: 1, purpose: 'The existing aspect route termination.' },
    ],
    additions: [
      { name: 'Stored document leaves', count: 3, purpose: 'A cached document remains in each store.' },
      { name: 'Variant key inlays', count: 3, purpose: 'Host, locale and path form an explicit public variant.' },
      { name: 'Returned document', count: 1, purpose: 'A separate copy leaves, preserving the cached original.' },
      { name: 'Lookup envelope', count: 1, purpose: 'A request and its document reply are visually distinct.' },
      { name: 'Reply fold', count: 1, purpose: 'The returned object reads as a document.' },
      { name: 'Store footing', count: 1, purpose: 'The selected store has a clear local receiving surface.' },
    ],
  },
  gateway: {
    object: 'An origin doorway with a matching identity card and key',
    mechanism: 'Identity is checked, the lock releases, the door opens, and only then does the actor context pass.',
    existing: [
      { name: 'Arch', count: 1, purpose: 'The recognizable origin entrance.' },
      { name: 'Threshold and approach steps', count: 3, purpose: 'A public approach ends at the source site.' },
      { name: 'Door', count: 1, purpose: 'Admission has a visible opening.' },
      { name: 'Key ring, shaft and teeth', count: 4, purpose: 'A matching credential unlocks entry.' },
      { name: 'Door knob', count: 1, purpose: 'A finished moving door face.' },
      { name: 'Perspective contact', count: 1, purpose: 'The existing aspect route termination.' },
    ],
    additions: [
      { name: 'Hinge leaves', count: 2, purpose: 'The door opens around a real mounted edge.' },
      { name: 'Hinge pins', count: 2, purpose: 'The moving door and fixed arch share a readable axis.' },
      { name: 'Threshold inlay', count: 1, purpose: 'The identity context visibly crosses the origin line.' },
      { name: 'Identity card and embossed actor', count: 2, purpose: 'The actor context is recognizable before and after passage.' },
      { name: 'Lock escutcheon and bolt', count: 2, purpose: 'Credential matching visibly releases a latch.' },
      { name: 'Identity reader and bezel', count: 2, purpose: 'Identity checking is distinct from the door movement.' },
    ],
  },
  experience: {
    object: 'A document surface composed from fragments beside its phone view',
    mechanism: 'Three fragments expose their receiving slots, settle into one owner, and form the same coherent document on two surfaces.',
    existing: [
      { name: 'Browser frame, document and chrome', count: 3, purpose: 'The recognizable composed desktop document.' },
      { name: 'Browser controls', count: 3, purpose: 'The surface reads as a browser.' },
      { name: 'Document fragments', count: 3, purpose: 'Independent content joins one document owner.' },
      { name: 'Phone shell and document', count: 2, purpose: 'A second surface shares the coherent experience.' },
      { name: 'Cursor', count: 1, purpose: 'A reader interacts with the composed result.' },
      { name: 'Perspective contact', count: 1, purpose: 'The existing aspect route termination.' },
    ],
    additions: [
      { name: 'Document binding edge', count: 1, purpose: 'One owner holds the document together.' },
      { name: 'Fragment receiving slots', count: 3, purpose: 'Fragments visibly fit explicit positions.' },
      { name: 'Phone fragments', count: 3, purpose: 'The second view expresses the same composition.' },
      { name: 'Owner seal', count: 1, purpose: 'One owner remains visible after composition.' },
      { name: 'Cursor contact', count: 1, purpose: 'The pointer lands on the composed surface.' },
    ],
  },
  business: {
    object: 'A stationary domain core with two interlocking extensions',
    mechanism: 'Extensions expose and match their ports while the central core stays fixed; only the joined contract can commit a new revision.',
    existing: [
      { name: 'Core and two extension pieces', count: 3, purpose: 'Core invariants and plugin composition are recognizable jigsaw objects.' },
      { name: 'Piece seals', count: 3, purpose: 'Each piece retains its own identity.' },
      { name: 'Seal rims', count: 3, purpose: 'The seals sit on real piece faces.' },
      { name: 'Perspective contact', count: 1, purpose: 'The existing aspect route termination.' },
    ],
    additions: [
      { name: 'Extension contract inlays', count: 2, purpose: 'Two explicit joining contracts.' },
      { name: 'Core boundary rim', count: 1, purpose: 'The core retains a distinct boundary after plugins join.' },
      { name: 'Invariant lock and core seal', count: 2, purpose: 'A joined plugin cannot erase the owner rules.' },
      { name: 'Extension descriptors', count: 2, purpose: 'The two plugins remain distinct peers.' },
      { name: 'Commit record and revision stamp', count: 2, purpose: 'A domain change follows composition and validation.' },
    ],
  },
  runtime: {
    object: 'A compute package beside a durable record store',
    mechanism: 'A bound workload executes across three cells; its result enters the store only after execution completes.',
    existing: [
      { name: 'Foundation and inset', count: 2, purpose: 'Explicit infrastructure supports the workload.' },
      { name: 'Foundation feet', count: 2, purpose: 'The runtime has physical support.' },
      { name: 'Compute package and face', count: 2, purpose: 'A recognizable place for execution.' },
      { name: 'Execution cells', count: 3, purpose: 'Owned work progresses in a finite sequence.' },
      { name: 'Store body and lid', count: 2, purpose: 'Execution and durable storage are distinct bindings.' },
      { name: 'Store rims', count: 2, purpose: 'The store has a seated closed boundary.' },
      { name: 'Perspective contact', count: 1, purpose: 'The existing aspect route termination.' },
    ],
    additions: [
      { name: 'Compute sockets', count: 3, purpose: 'Execution cells remain bound to their package.' },
      { name: 'Execution contacts', count: 3, purpose: 'The sequential cells visibly hand work onward.' },
      { name: 'Storage binding band', count: 1, purpose: 'Persistence is an explicit infrastructure binding.' },
      { name: 'Journal leaf', count: 1, purpose: 'The write enters a durable record.' },
      { name: 'Persisted receipt', count: 1, purpose: 'The completed outcome is distinct from running work.' },
      { name: 'Storage port', count: 1, purpose: 'The record enters through a real storage boundary.' },
    ],
  },
};
