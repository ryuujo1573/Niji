import assert from 'node:assert/strict';
import * as THREE from 'three';
import { aspectFlows, ports, type Endpoint, type PortId } from '../src/data/aspect-flows';
import { layerEntries } from '../src/data/sculpture-model';
import { entityFrame } from '../src/data/entity-model';
import { makeSculptures } from '../src/scripts/sculptures';
import { flowBeatAt, flowTransformAt, flowTransitCurve, makeFlowScene } from '../src/scripts/flow-scene';

let canvasDraws = 0;
const renderedText: string[] = [];
const canvasContext = () => ({
  fillStyle: '', font: '', textAlign: 'left', textBaseline: 'top',
  clearRect() { canvasDraws++; }, fillRect() { canvasDraws++; },
  save() {}, restore() {}, beginPath() {}, roundRect() {}, clip() {},
  fillText(text: string) { canvasDraws++; renderedText.push(text); },
  measureText(text: string) { return { width: text.length * 22 }; },
});
const originalDocument = globalThis.document;
Object.defineProperty(globalThis, 'document', {
  configurable: true,
  value: {
    createElement(name: string) {
      assert.equal(name, 'canvas');
      const context = canvasContext();
      return { width: 1, height: 1, getContext: () => context };
    },
  },
});

const root = new THREE.Group();
const sculptures = makeSculptures(root);
const scene = makeFlowScene(root, sculptures.items);
const entity = scene.group.children.find(child => child.userData.role === 'flow-entity')!;
const stations = scene.group.children.filter(child => child.userData.endpoint);
const inputWitness = scene.group.children.find(child => child.userData.role === 'input-witness')!;
const spanRecords = new Map<string, THREE.Object3D>();
const parentLinks: THREE.Object3D[] = [];
const relatedObjects: THREE.Object3D[] = [];
scene.group.traverse(object => {
  if (object.userData.entity?.type === 'Span') spanRecords.set(object.userData.entity.spanId, object);
  if (object.userData.relationship?.type === 'parent-span') parentLinks.push(object);
  if (object.userData.entity) relatedObjects.push(object);
});
const entityBounds = new THREE.Box3(), meshBounds = new THREE.Box3();
const endpointContact = (id: Endpoint, kind: 'work' | 'exit') => {
  const index = layerEntries.findIndex(layer => layer.id === id);
  const owner = index >= 0 ? sculptures.items[index] : stations.find(station => station.userData.endpoint === id)!;
  const group = 'group' in owner ? owner.group as THREE.Group : owner as THREE.Object3D;
  const contacts = 'ports' in owner ? owner.ports : owner.userData.contacts;
  group.updateMatrix();
  return contacts[kind].clone().applyMatrix4(group.matrix) as THREE.Vector3;
};
function visibleBounds() {
  root.updateMatrixWorld(true); entityBounds.makeEmpty();
  entity.traverseVisible(object => {
    if (object instanceof THREE.Mesh) {
      if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
      meshBounds.copy(object.geometry.boundingBox!).applyMatrix4(object.matrixWorld);
      entityBounds.union(meshBounds);
    }
  });
  return entityBounds;
}
function mainTexture() {
  let texture: THREE.Texture | undefined;
  entity.traverseVisible(object => {
    if (object instanceof THREE.Mesh) {
      const material = object.material as THREE.MeshBasicMaterial;
      if (material.map?.image.width === 768) texture = material.map;
    }
  });
  assert.ok(texture, 'the entity must retain its own field display');
  return texture;
}
function close(actual: THREE.Vector3, expected: THREE.Vector3, message: string) {
  assert.ok(actual.distanceTo(expected) < 1e-7, message);
}
function mountedAt(id: Endpoint, kind: 'work' | 'exit') {
  const contact = endpointContact(id, kind), bounds = visibleBounds();
  assert.ok(bounds.min.x <= contact.x && bounds.max.x >= contact.x, `${id}: the entity must cover the contact horizontally`);
  assert.ok(bounds.min.y <= contact.y && bounds.max.y >= contact.y, `${id}: the entity must cover the contact vertically`);
  const backGap = bounds.min.z - contact.z;
  assert.ok(backGap > -.00001 && backGap < .006, `${id}: the entity back must sit on its declared surface, gap=${backGap}`);
}

let samples = 0, peakActiveMeshes = 0, steps = 0;
try {
  assert.equal(flowBeatAt(.45999).phase, 'arriving');
  assert.equal(flowBeatAt(.46).phase, 'working');
  assert.equal(flowBeatAt(.63999).transformed, false);
  assert.equal(flowBeatAt(.64).transformed, true);
  assert.equal(flowBeatAt(.74).phase, 'released');
  assert.equal(flowBeatAt(.89999, false, .9).transformed, false);
  assert.equal(flowBeatAt(.89999, false, .9).phase, 'working');
  assert.equal(flowBeatAt(.9, false, .9).transformed, true);
  assert.equal(flowBeatAt(.9, false, .9).phase, 'released');
  assert.equal(flowBeatAt(0, true, .9).transformed, true);
  assert.equal(flowBeatAt(0, true, .9).release, 1);
  assert.equal(flowTransformAt(), .64);
  assert.equal(spanRecords.size, 6, 'six spans retain six distinct identities');
  let roots = 0;
  spanRecords.forEach((object, id) => {
    const record = object.userData.entity;
    assert.equal(record.spanId, id);
    if (record.parentSpanId === 'root') roots++;
    else {
      const parent = spanRecords.get(record.parentSpanId);
      assert.ok(parent, 'every child refers to an existing span');
      assert.equal(parent.userData.entity.traceId, record.traceId, 'a parent relationship stays within its trace');
    }
    const identities: THREE.Texture[] = [];
    object.traverse(child => { if (child instanceof THREE.Mesh && (child.material as THREE.MeshBasicMaterial).map) identities.push((child.material as THREE.MeshBasicMaterial).map!); });
    assert.equal(identities.length, 1, 'each receipt has its own identity face');
    object.userData.testIdentityTexture = identities[0];
  });
  assert.equal(roots, 1);
  assert.equal(parentLinks.length, 5);
  parentLinks.forEach(object => {
    const relation = object.userData.relationship;
    assert.equal(spanRecords.get(relation.child)?.userData.entity.parentSpanId, relation.parent, 'a tether connects the actual referenced parent');
  });
  const approval = relatedObjects.find(object => object.userData.entity.type === 'Approval')!;
  const audit = relatedObjects.find(object => object.userData.entity.type === 'AuditEvent')!;
  const membership = relatedObjects.find(object => object.userData.entity.type === 'Membership')!;
  assert.ok(approval && audit && membership);
  assert.ok(approval.userData.entity.changeId && approval.userData.entity.baseRevisionId && approval.userData.entity.changeDigest, 'approval binds a change, base revision and digest');
  assert.equal(audit.userData.entity.changeId, approval.userData.entity.changeId, 'approval and audit reference the same change');
  assert.notEqual(approval, audit, 'an approval certificate is a separate object from audit evidence');
  assert.ok(membership.userData.entity.actorId && membership.userData.entity.tenantId, 'membership relates an actor and a tenant');
  assert.notEqual(membership.parent, entity, 'membership is not stored as part of the carried record');

  const from = new THREE.Vector3(-1, 3, .4), to = new THREE.Vector3(1, -2, .6);
  const curve = flowTransitCurve(from, to);
  close(curve.getPoint(0), from, 'the route starts at its mounted source');
  close(curve.getPoint(1), to, 'the route ends at its mounted destination');
  assert.ok(curve.getTangent(0).z > 0 && curve.getTangent(1).z < 0, 'travel leaves and approaches the outward faces');
  for (let index = 0; index <= 100; index++) assert.ok(curve.getPoint(index / 100).z >= .4, 'the transit curve stays in front of the contact planes');

  for (const theme of ['light', 'dark'] as const) {
    for (const [lens, model] of aspectFlows.entries()) {
      for (const [index, step] of model.steps.entries()) {
        const transformAt = flowTransformAt(step), target = step.route.at(-1)!;
        const persistence = step.effect === 'commit';
        assert.equal(transformAt, persistence ? .9 : .64);
        const textStart = renderedText.length;
        scene.setStep(lens, step, theme, index);
        scene.update(0, false);
        const setupDraws = canvasDraws;
        const expectedStations = [...new Set([...step.route.filter(id => id in ports), ...(lens === 1 && step.kind === 'response' ? ['collector'] : [])])].sort();
        const visibleStations = stations.filter(station => station.visible).map(station => station.userData.endpoint as PortId).sort();
        assert.deepEqual(visibleStations, expectedStations, 'both source and destination external stations must exist only when involved');
        stations.forEach(station => {
          const port = ports[station.userData.endpoint as PortId];
          assert.equal(station.position.x, port.x); assert.equal(station.position.y, port.y);
        });
        const previousFields = entityFrame(lens, index, false).fields, outputFields = entityFrame(lens, index, true).fields;
        const painted = renderedText.slice(textStart);
        for (const value of [...Object.values(previousFields), ...Object.values(outputFields)]) assert.ok(painted.includes(value), `the object face must contain the real value: ${value}`);

        const usesMainTexture = lens !== 1 || step.kind === 'response';
        scene.update(transformAt - .00001, false); const beforeTexture = usesMainTexture ? mainTexture() : null;
        scene.update(transformAt, false); if (usesMainTexture) assert.notEqual(mainTexture(), beforeTexture, 'the displayed snapshot changes at the actual result beat');
        mountedAt(target, persistence ? 'exit' : 'work');
        scene.update(.46, false); mountedAt(target, 'work');
        const work = scene.update(.74, false).packet.clone(), halfway = scene.update(.82, false).packet.clone(), output = scene.update(1, false).packet.clone();
        if (persistence) {
          assert.ok(halfway.distanceTo(work) > .1, 'the entity must move toward storage while its result remains pending');
          assert.equal(scene.update(.82, false).transformed, false, 'persistence cannot be claimed in flight');
          assert.ok(output.distanceTo(work) > .5, 'execution and storage are distinct mounted contacts');
        } else if (target === 'runtime') close(work, output, 'configuration work does not masquerade as a store commit');

        const moments = [...new Set([...Array.from({ length: 101 }, (_, i) => i / 100), transformAt - .00001, transformAt])].sort((a, b) => a - b);
        for (const p of moments) {
          const result = scene.update(p, false);
          assert.ok([...result.packet.toArray(), ...result.focus.toArray(), ...(result.port?.toArray() ?? [])].every(Number.isFinite), 'every rendered point is finite');
          assert.equal(result.transformed, p >= transformAt);
          const pausedPosition = result.packet.clone(), pausedFocus = result.focus.clone(), texture = usesMainTexture ? mainTexture() : null;
          const paused = scene.update(p, false);
          close(paused.packet, pausedPosition, 'pausing freezes the carried entity'); close(paused.focus, pausedFocus, 'pausing freezes the camera focus'); if (usesMainTexture) assert.equal(mainTexture(), texture);
          if (lens === 1) spanRecords.forEach(object => object.traverse(child => { if (child instanceof THREE.Mesh && (child.material as THREE.MeshBasicMaterial).map) assert.equal((child.material as THREE.MeshBasicMaterial).map, object.userData.testIdentityTexture, 'span identities never morph into another span'); }));
          const beforeRecord = entityFrame(lens, index, false).record, afterRecord = entityFrame(lens, index, true).record;
          if (p <= .56 || p >= .64) assert.equal(inputWitness.visible, usesMainTexture && beforeRecord.id !== afterRecord.id && p >= .64, 'a newly created entity retains its distinct input witness');
          assert.equal(membership.visible, lens === 3 && target === 'gateway', 'membership remains a Gateway relationship fact');
          let activeMeshes = 0; scene.group.traverseVisible(object => { if (object instanceof THREE.Mesh) activeMeshes++; });
          peakActiveMeshes = Math.max(peakActiveMeshes, activeMeshes); samples++;
        }
        const completed = scene.update(1, false).packet.clone(), still = scene.update(0, true);
        close(still.packet, completed, 'reduced motion shows the exact completed output'); assert.equal(still.transformed, true); assert.equal(still.phase, 'released');
        scene.setStep(lens, step, theme, index);
        assert.equal(canvasDraws, setupDraws, 'animation and repeated scene updates do not paint canvas textures');
        steps++;
      }
    }
  }
  assert.ok(peakActiveMeshes <= 45, `the active scene must stay within its 45-mesh budget: ${peakActiveMeshes}`);
  scene.setStep(-1, undefined, 'light', 0); let hiddenMeshes = 0; scene.group.traverseVisible(object => { if (object instanceof THREE.Mesh) hiddenMeshes++; });
  assert.equal(hiddenMeshes, 0);
  console.log(JSON.stringify({ steps, samples, peakActiveMeshes, checks: ['causal result beats', 'declared surface contacts', 'external endpoints', 'finite poses', 'pause determinism', 'cached face textures', 'reduced-motion output'], scope: 'scene model and declared contacts; not a complete solid-intersection or rendered-pixel audit' }));
} finally {
  scene.dispose(); sculptures.dispose();
  if (originalDocument === undefined) Reflect.deleteProperty(globalThis, 'document');
  else Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument });
}
