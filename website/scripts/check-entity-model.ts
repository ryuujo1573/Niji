import assert from 'node:assert/strict';
import { aspectFlows } from '../src/data/aspect-flows';
import { entityFrame, entityModelNote, entityOperations, entityRecords, entityRelations, entityRelationTypes, type EntityRef } from '../src/data/entity-model';

const records = Object.values(entityRecords), recordIds = new Set(records.map(record => record.id));
assert.equal(records.length, recordIds.size);
assert.equal(entityRelations.length, new Set(entityRelations.map(relation => relation.id)).size);
assert(entityModelNote.includes('Illustrative ER fixtures'));
const checkRef = (reference: EntityRef) => { assert(recordIds.has(reference.id), `Dangling entity ${reference.id}`); assert.equal(entityRecords[reference.id].type, reference.type, `Entity ${reference.id} changes type`); };
records.forEach(record => { assert(Object.isFrozen(record) && Object.isFrozen(record.fields)); assert(record.id && record.type && Object.keys(record.fields).length); });
for (const relation of entityRelations) {
  checkRef(relation.from); checkRef(relation.to);
  const definition = entityRelationTypes[relation.kind];
  assert.equal(relation.from.type, definition.from); assert.equal(relation.to.type, definition.to);
}
for (const [kind, definition] of Object.entries(entityRelationTypes)) {
  for (const [side, type, cardinality] of [['from', definition.from, definition.outgoing], ['to', definition.to, definition.incoming]] as const) {
    for (const record of records.filter(record => record.type === type)) {
      const degree = entityRelations.filter(relation => relation.kind === kind && relation[side].id === record.id).length;
      assert(degree >= cardinality.min && (cardinality.max === null || degree <= cardinality.max), `${record.id} violates ${kind} ${side} cardinality: ${degree}`);
    }
  }
}

let frames = 0;
const immutableSnapshot = JSON.stringify(entityRecords);
for (const [lens, flow] of aspectFlows.entries()) {
  const operations = entityOperations[flow.id]; assert.equal(operations.length, flow.steps.length);
  for (const [index, operation] of operations.entries()) {
    assert.equal(flow.steps[index].effect === 'commit', operation.kind === 'persist', `Commit effect and entity operation disagree at ${flow.id}:${index}`);
    assert(Object.isFrozen(operation) && Object.isFrozen(operation.inputs) && Object.isFrozen(operation.outputs));
    [...operation.inputs, ...operation.outputs, operation.primaryInput, operation.primaryOutput].forEach(checkRef);
    assert(operation.inputs.some(input => input.id === operation.primaryInput.id));
    assert(operation.outputs.some(output => output.id === operation.primaryOutput.id));
    const before = entityFrame(lens, index, false), after = entityFrame(lens, index, true);
    assert.equal(before.record.id, operation.primaryInput.id); assert.equal(after.record.id, operation.primaryOutput.id);
    assert.deepEqual(after.fields, flow.steps[index].fields);
    assert.deepEqual(before.fields, Object.fromEntries(Object.entries(before.record.fields).slice(0, 3)));
    if (before.record.id === after.record.id) assert.strictEqual(before.record, after.record);
    else assert.notStrictEqual(before.record, after.record);
    before.fields['test-only'] = 'not canonical'; after.fields['test-only'] = 'not canonical';
    frames += 2;
  }
}
assert.equal(JSON.stringify(entityRecords), immutableSnapshot, 'Display frames mutate the canonical entities');
assert.throws(() => entityFrame(-1, 0, true), RangeError);
assert.throws(() => entityFrame(0, 100, true), RangeError);
const persistence = Object.entries(entityOperations).flatMap(([aspect, operations]) => operations.filter(operation => operation.kind === 'persist').map(operation => ({ aspect, id: operation.id })));
assert.deepEqual(persistence, [{ aspect: 'policy', id: 'policy:6' }], 'An explanatory read or telemetry event invents a write');

const related = (kind: keyof typeof entityRelationTypes, id: string) => entityRelations.filter(relation => relation.kind === kind && relation.from.id === id).map(relation => relation.to.id);
const change = entityRecords['change-042'], approval = entityRecords['approval-042'], commit = entityRecords['commit-043'], audit = entityRecords['audit-043'];
for (const key of ['revision', 'action', 'digest', 'tenant']) assert.equal(approval.fields[key], change.fields[key], `Approval is not bound to the exact ${key}`);
assert.deepEqual(related('approval-change', approval.id), [change.id]); assert.deepEqual(related('approval-revision', approval.id), [change.fields.revision]);
assert.deepEqual(related('revision-page', approval.fields.revision), related('change-page', change.id));
assert.equal(commit.fields.expectedRevision, change.fields.revision); assert.equal(commit.fields.revision, 'page@43');
assert.equal(related('revision-previous', commit.fields.revision)[0], change.fields.revision);
assert.equal(audit.fields.revision, commit.fields.revision); assert.equal(audit.fields.change, change.id); assert.equal(audit.fields.digest, change.fields.digest);
assert.equal(entityRecords['decision-041'].fields.decision, 'approval required'); assert.equal(entityRecords['decision-042'].fields.decision, 'allow after recheck');
assert.notEqual('decision-041', 'decision-042');
for (const id of ['decision-041', 'decision-042']) for (const key of ['revision', 'action', 'digest', 'tenant']) assert.equal(entityRecords[id].fields[key], change.fields[key]);

const membership = entityRecords['membership-7-acme'], context = entityRecords['context-7-acme-017'];
assert.deepEqual(related('membership-actor', membership.id), ['editor-7']); assert.deepEqual(related('membership-tenant', membership.id), ['acme']);
assert.deepEqual(related('context-membership', context.id), [membership.id]);
assert.deepEqual(related('context-actor', context.id), related('membership-actor', membership.id));
assert.deepEqual(related('context-tenant', context.id), related('membership-tenant', membership.id));
for (const recordId of ['page-17', 'page@42', 'page@43', 'page-view-017', context.id]) assert.equal(entityRecords[recordId].fields.tenant, membership.fields.tenant);
assert.equal(entityRecords['page-17'].fields.rowId, '17');
assert(entityOperations.tenant.every(operation => operation.kind !== 'persist'));

const spans = records.filter(record => record.type === 'span'); assert.equal(spans.length, 6);
for (const span of spans) {
  assert.equal(span.fields.trace, '7b2e…a901');
  const parents = related('span-parent', span.id);
  assert.deepEqual(parents, span.fields.parent === 'none' ? [] : [span.fields.parent]);
  parents.forEach(parent => assert.equal(entityRecords[parent].fields.trace, span.fields.trace));
  const visited = new Set<string>([span.id]); let parent = parents[0];
  while (parent) { assert(!visited.has(parent), 'Span parent cycle'); visited.add(parent); parent = related('span-parent', parent)[0]; }
}
assert.equal(related('trace-span', '7b2e…a901').length, spans.length);
assert.equal(related('view-export', 'trace-view-006').length, 6);
for (const batch of records.filter(record => record.type === 'span-export')) assert.deepEqual(related('export-span', batch.id), [batch.fields.span]);
assert.deepEqual(related('response-request', 'response-observe-042'), ['request-observe-042']);
assert.notEqual(entityOperations.observe[7].primaryOutput.id, entityOperations.observe[7].primaryInput.id);

const cache = entityRecords['cache-ja-guide-042'], document = entityRecords['document-ja-042'];
assert.notEqual(cache.id, document.id); assert.deepEqual(related('cache-document', cache.id), [document.id]);
assert.equal(entityRecords[related('document-revision', document.id)[0]].fields.locale, document.fields.locale);
assert.equal(entityRecords[related('document-catalog', document.id)[0]].fields.locale, document.fields.locale);
assert.equal(cache.fields.cacheKey, aspectFlows[0].steps[1].fields.cacheKey);
assert.equal(entityOperations.locale[1].primaryOutput.type, 'cache-lookup');

assert.deepEqual(related('registration-instance', 'registration-content-a-42'), ['content-a@42']);
assert.deepEqual(related('registration-session', 'registration-content-a-42'), ['zk-session-42']);
assert.deepEqual(related('discovery-registration', 'discovery-content-017'), ['registration-content-a-42']);
assert.deepEqual(related('call-instance', 'call-017'), ['content-a@42']);
assert.deepEqual(related('request-call', 'GetPageRequest-017'), ['call-017']); assert.deepEqual(related('reply-call', 'PageReply-017'), ['call-017']);
assert.deepEqual(related('rpc-request-page', 'GetPageRequest-017'), ['page-17']); assert.deepEqual(related('rpc-reply-revision', 'PageReply-017'), ['page@42']);
assert.deepEqual(related('revision-page', related('rpc-reply-revision', 'PageReply-017')[0]), related('rpc-request-page', 'GetPageRequest-017'));
assert.equal(entityRecords['call-017'].fields.endpoint, entityRecords['content-a@42'].fields.endpoint);
assert.equal(entityRecords['discovery-content-017'].fields.endpoint, entityRecords['registration-content-a-42'].fields.endpoint);
assert.equal(entityRecords['GetPageRequest-017'].fields.tenant, entityRecords['PageReply-017'].fields.tenant);
assert(entityOperations.rpc.every(operation => operation.kind !== 'persist'));
assert.notEqual(entityRecords['registration-content-a-42'].type, entityRecords['GetPageRequest-017'].type);

console.log(`Entity fixtures passed: ${records.length} immutable identities, ${entityRelations.length} typed relations with cardinality checks, ${frames} input/output frames; revision-bound approval, tenant membership, span ancestry, separate cache copies and RPC discovery/call records.`);
