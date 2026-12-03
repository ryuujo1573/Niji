import assert from 'node:assert/strict';
import { aspectFlows, ports } from '../src/data/aspect-flows';
import { aspects, layers, journeys } from '../src/data/architecture';

assert.deepEqual(layers.map(layer => layer.id), ['edge', 'cdn', 'gateway', 'experience', 'business', 'runtime']);
assert.deepEqual(aspectFlows.map(flow => flow.id), aspects.map(aspect => aspect.id));
const endpoints = new Set([...layers.map(layer => layer.id), ...Object.keys(ports)]);
for (const flow of aspectFlows) {
  assert(flow.steps.length > 4);
  for (const step of flow.steps) {
    assert(layers.some(layer => layer.id === step.at));
    assert(step.route.length > 0 && step.route.every(id => endpoints.has(id)), `Invalid route in ${flow.id}: ${step.title}`);
    assert(Object.keys(step.fields).length >= 2 && Object.keys(step.fields).length <= 4);
  }
}
const locale = aspectFlows.find(flow => flow.id === 'locale')!;
assert(locale.steps.every(step => step.fields.locale === 'ja-JP'));
assert.equal(locale.steps[1].fields.cacheKey, locale.steps.at(-1)!.fields.cacheKey);
assert.deepEqual(locale.steps.at(-1)!.route, ['experience', 'gateway', 'cdn', 'edge']);
const spans = aspectFlows.find(flow => flow.id === 'observe')!.steps;
assert(spans.every(step => step.fields.trace === spans[0].fields.trace));
for (let i = 1; i < 6; i++) assert.equal(spans[i].fields.span.split(' ← ')[1], spans[i - 1].fields.span.split(' ← ')[0]);
assert.equal(spans.find(step => step.kind === 'telemetry')!.route.at(-1), 'collector');
assert(!spans.at(-1)!.route.includes('collector'));
const policy = aspectFlows.find(flow => flow.id === 'policy')!.steps;
assert(policy.slice(0, 6).every(step => step.fields.revision === 'page@42'));
assert(policy[4].fields.approval.includes('digest:d42'));
assert(policy[5].fields.approval.includes('digest:d42'));
assert(policy[6].fields.audit && policy[6].fields.revision.includes('page@43'));
const tenant = aspectFlows.find(flow => flow.id === 'tenant')!.steps;
assert(tenant.every(step => step.fields.tenant === 'acme'));
assert.equal(tenant[1].fields.cache, 'private: BYPASS');
assert.equal(tenant[2].fields.membership, 'verified');
assert(tenant[4].fields.query.includes('tenant=acme'));
assert(tenant[5].fields.storageKey.startsWith('acme /'));
const rpc = aspectFlows.find(flow => flow.id === 'rpc')!.steps;
assert(rpc.slice(0, 3).every(step => step.kind === 'control' && step.route.includes('registry')));
assert(rpc.slice(3).every(step => !step.route.includes('registry')));
assert.equal(rpc[3].fields.method, rpc.at(-1)!.fields.method);
assert.equal(rpc[3].fields.deadline, '350 ms');
assert(rpc.every(step => !step.route.includes('edge') && !step.route.includes('cdn')));
assert(journeys.public.steps.map(i => layers[i].id).includes('gateway'));
console.log(`Aspect fixtures passed: ${aspectFlows.length} perspectives, ${aspectFlows.reduce((sum, flow) => sum + flow.steps.length, 0)} steps; context, scope, approval and discovery invariants checked.`);
