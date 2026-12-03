import assert from 'node:assert/strict';
import * as THREE from 'three';
import { exhibitAt, exhibitCycleSeconds } from '../src/data/exhibit-motion';
import { makeSculptures, type Sculpture } from '../src/scripts/sculptures';

type Surface = { triangle: THREE.Triangle; bounds: THREE.Box3; edges: THREE.Vector3[]; normal: THREE.Vector3 };
type Tree = { bounds: THREE.Box3; surfaces?: Surface[]; children?: [Tree, Tree] };
const tolerance = 1e-7;
const root = new THREE.Group();
const { items } = makeSculptures(root);
const failures = new Map<string, { count: number; first: string }>();
const item = (id: Sculpture['id']) => items.find(sculpture => sculpture.id === id)!;
const material = (mesh: THREE.Mesh) => mesh.material as THREE.MeshStandardMaterial;
function expect(condition: boolean, key: string, detail: string) {
  if (condition) return;
  const failure = failures.get(key); if (failure) failure.count++; else failures.set(key, { count: 1, first: detail });
}
function tagged<T extends THREE.Object3D>(owner: Sculpture, part: string): T {
  const found: THREE.Object3D[] = []; owner.group.traverse(object => { if (object.userData.part === part) found.push(object); });
  assert.equal(found.length, 1, `Expected one ${owner.id}:${part}`); return found[0] as T;
}
function explained(owner: Sculpture, text: string): THREE.Mesh {
  const found = owner.meshes.filter(mesh => String(mesh.userData.meaning).includes(text));
  assert.equal(found.length, 1, `Expected one ${owner.id} mesh explaining ${text}`); return found[0];
}
function poseAt(time: number) {
  items.forEach(sculpture => {
    sculpture.meshes.forEach(mesh => { material(mesh).opacity = 1; });
    const pose = exhibitAt(sculpture.id, time); sculpture.action(pose.progress, time, pose);
  }); root.updateMatrixWorld(true);
}
function surfacesOf(mesh: THREE.Mesh): Surface[] {
  const positions = mesh.geometry.getAttribute('position'), indices = mesh.geometry.index;
  const surfaces: Surface[] = [];
  for (let index = 0; index < (indices?.count ?? positions.count); index += 3) {
    const vertices = [0, 1, 2].map(offset => new THREE.Vector3().fromBufferAttribute(positions, indices ? indices.getX(index + offset) : index + offset).applyMatrix4(mesh.matrixWorld));
    const triangle = new THREE.Triangle(...vertices as [THREE.Vector3, THREE.Vector3, THREE.Vector3]);
    if (triangle.getArea() < 1e-12) continue;
    surfaces.push({ triangle, bounds: new THREE.Box3().setFromPoints(vertices), edges: [vertices[1].clone().sub(vertices[0]), vertices[2].clone().sub(vertices[1]), vertices[0].clone().sub(vertices[2])], normal: triangle.getNormal(new THREE.Vector3()) });
  }
  return surfaces;
}
function treeOf(surfaces: Surface[]): Tree {
  const bounds = surfaces.reduce((box, surface) => box.union(surface.bounds), new THREE.Box3());
  if (surfaces.length <= 8) return { bounds, surfaces };
  const extent = bounds.getSize(new THREE.Vector3()), axis = extent.x >= extent.y && extent.x >= extent.z ? 'x' : extent.y >= extent.z ? 'y' : 'z';
  const ordered = [...surfaces].sort((a, b) => a.bounds.min[axis] + a.bounds.max[axis] - b.bounds.min[axis] - b.bounds.max[axis]);
  const middle = Math.floor(ordered.length / 2);
  return { bounds, children: [treeOf(ordered.slice(0, middle)), treeOf(ordered.slice(middle))] };
}
function candidates(tree: Tree, bounds: THREE.Box3, output: Surface[]) {
  if (!tree.bounds.intersectsBox(bounds)) return;
  if (tree.surfaces) { tree.surfaces.forEach(surface => { if (surface.bounds.intersectsBox(bounds)) output.push(surface); }); return; }
  tree.children!.forEach(child => candidates(child, bounds, output));
}
function trianglesMeet(a: Surface, b: Surface) {
  const axes = [a.normal, b.normal, ...a.edges.flatMap(left => b.edges.map(right => new THREE.Vector3().crossVectors(left, right))), ...a.edges.map(edge => new THREE.Vector3().crossVectors(a.normal, edge)), ...b.edges.map(edge => new THREE.Vector3().crossVectors(b.normal, edge))];
  const av = [a.triangle.a, a.triangle.b, a.triangle.c], bv = [b.triangle.a, b.triangle.b, b.triangle.c];
  return axes.every(axis => {
    if (axis.lengthSq() < 1e-20) return true;
    const ap = av.map(vertex => vertex.dot(axis)), bp = bv.map(vertex => vertex.dot(axis)), margin = tolerance * axis.length();
    return Math.max(...ap) >= Math.min(...bp) - margin && Math.max(...bp) >= Math.min(...ap) - margin;
  });
}
function firstSurfaceContact(mesh: THREE.Mesh, tree: Tree) {
  for (const surface of surfacesOf(mesh)) {
    const nearby: Surface[] = []; candidates(tree, surface.bounds, nearby);
    for (const other of nearby) if (trianglesMeet(surface, other)) return surface.bounds.clone().intersect(other.bounds).getCenter(new THREE.Vector3());
  }
  return null;
}
function rayHits(surfaces: Surface[], origin: THREE.Vector3, direction: THREE.Vector3) {
  const ray = new THREE.Ray(origin, direction), intersection = new THREE.Vector3(), hits: THREE.Vector3[] = [];
  surfaces.forEach(({ triangle }) => { if (ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, intersection)) hits.push(intersection.clone()); });
  return hits;
}
function matingProfile(mesh: THREE.Mesh, side: 'left' | 'right') {
  const source = (mesh.geometry as THREE.ExtrudeGeometry).parameters.shapes;
  const shape = Array.isArray(source) ? source[0] : source;
  const points: THREE.Vector3[] = [], segments: THREE.Line3[] = [];
  shape.curves.forEach(curve => {
    const from = curve.getPoint(0), to = curve.getPoint(1), center = curve.getPoint(.5);
    if (center.x * (side === 'left' ? -1 : 1) <= 0 || !(curve.type === 'CubicBezierCurve' || Math.abs(from.x - to.x) < tolerance)) return;
    const samples = curve.getPoints(curve.type === 'CubicBezierCurve' ? 256 : 8).map(point => new THREE.Vector3(point.x, point.y, 0).applyMatrix4(mesh.matrixWorld));
    points.push(...samples); samples.slice(1).forEach((point, index) => segments.push(new THREE.Line3(samples[index], point)));
  });
  assert(points.length > 20 && segments.length > 20, 'The actual source mating profile was not found');
  return { points, segments };
}
function profileClearances(from: ReturnType<typeof matingProfile>, to: ReturnType<typeof matingProfile>) {
  const nearest = new THREE.Vector3();
  return from.points.map(point => Math.min(...to.segments.map(segment => point.distanceTo(segment.closestPointToPoint(point, true, nearest)))));
}
function visible(mesh: THREE.Mesh) {
  if (material(mesh).opacity <= .001) return false;
  for (let ancestor: THREE.Object3D | null = mesh; ancestor; ancestor = ancestor.parent) if (!ancestor.visible) return false;
  return true;
}
function unchanged(actual: THREE.Matrix4, baseline: THREE.Matrix4) {
  return actual.elements.every((value, index) => Math.abs(value - baseline.elements[index]) < tolerance);
}

poseAt(0);
const gateway = item('gateway'), business = item('business'), cdn = item('cdn'), edge = item('edge');
const arch = tagged<THREE.Mesh>(gateway, 'gateway-arch'), door = tagged<THREE.Mesh>(gateway, 'gateway-door'), pivot = tagged<THREE.Group>(gateway, 'gateway-door-pivot');
const archTree = treeOf(surfacesOf(arch));
const pivotPosition = pivot.getWorldPosition(new THREE.Vector3()), pivotAxis = new THREE.Vector3(0, 1, 0).transformDirection(pivot.matrixWorld);
const hinges = gateway.meshes.filter(mesh => String(mesh.userData.meaning).includes('real hinge'));
assert.equal(hinges.length, 2); assert.equal(door.parent, pivot);
const core = explained(business, 'domain core retains'), plugins = business.meshes.filter(mesh => String(mesh.userData.meaning).includes('extension joins')).sort((a, b) => a.position.x - b.position.x);
assert.equal(plugins.length, 2);
const coreBaseline = core.matrixWorld.clone(), pluginBaselines = plugins.map(mesh => mesh.matrixWorld.clone());
const originals = cdn.meshes.filter(mesh => mesh.userData.part === 'cache-original').sort((a, b) => a.userData.variant - b.userData.variant);
assert.equal(originals.length, 3); assert.equal(new Set(originals.map(mesh => mesh.userData.variant)).size, 3);
const originalIdentity = originals.map(mesh => ({ uuid: mesh.uuid, parent: mesh.parent, matrix: mesh.matrix.clone(), variant: mesh.userData.variant, geometry: mesh.geometry, material: mesh.material }));
originals.forEach(mesh => assert.equal(mesh.parent?.userData.part, 'cache-drawer'));
const reply = explained(cdn, 'separate reply leaves'), credential = explained(gateway, 'Identity is a verified credential'), denied = explained(edge, 'rejected request does not enter');
assert(originals.every(mesh => mesh.uuid !== reply.uuid));
assert(reply.children.some(child => child instanceof THREE.Mesh)); assert(credential.children.some(child => child instanceof THREE.Mesh));

const coreBounds = new THREE.Box3().setFromObject(core), coreCenter = coreBounds.getCenter(new THREE.Vector3()), coreHeight = coreBounds.max.y - coreBounds.min.y;
const seamYs = [...Array.from({ length: 25 }, (_, index) => coreCenter.y + (index / 24 - .5) * coreHeight * .2), coreCenter.y - coreHeight * .35, coreCenter.y + coreHeight * .35];
const coreSurfaces = surfacesOf(core), pluginSurfaces = plugins.map(surfacesOf), seamGaps: number[][] = [[], []];
const originX = Math.min(...plugins.map(mesh => new THREE.Box3().setFromObject(mesh).min.x)) - 1;
seamYs.forEach(y => {
  const origin = new THREE.Vector3(originX, y, coreCenter.z), direction = new THREE.Vector3(1, 0, 0);
  const coreXs = rayHits(coreSurfaces, origin, direction).map(point => point.x);
  const leftXs = rayHits(pluginSurfaces[0], origin, direction).map(point => point.x), rightXs = rayHits(pluginSurfaces[1], origin, direction).map(point => point.x);
  assert(coreXs.length && leftXs.length && rightXs.length, 'A seam scan misses the actual piece profile');
  seamGaps[0].push(Math.min(...coreXs) - Math.max(...leftXs)); seamGaps[1].push(Math.min(...rightXs) - Math.max(...coreXs));
});
seamGaps.forEach((gaps, index) => {
  expect(Math.min(...gaps) > 0, 'plugin baseline clearance', `Plugin ${index}: minimum actual seam gap ${Math.min(...gaps)}`);
  const coreProfile = matingProfile(core, index === 0 ? 'left' : 'right'), pluginProfile = matingProfile(plugins[index], index === 0 ? 'right' : 'left');
  const clearances = [...profileClearances(coreProfile, pluginProfile), ...profileClearances(pluginProfile, coreProfile)];
  expect(Math.min(...clearances) > 0 && Math.max(...clearances) <= coreHeight * .1, 'complementary plugin profile', `Plugin ${index}: sampled source-boundary clearance ${Math.min(...clearances)} to ${Math.max(...clearances)} must stay positive and below one tenth of the core height`);
});
const coreTree = treeOf(coreSurfaces);
plugins.forEach((plugin, index) => {
  const contact = firstSurfaceContact(plugin, coreTree);
  expect(contact === null, 'plugin/core baseline surface contact', `Plugin ${index}: triangle contact near ${contact?.toArray().map(value => value.toFixed(5)).join(',')}`);
});

let portChecks = 0;
items.forEach(sculpture => {
  const surfaces = sculpture.meshes.filter(visible).flatMap(surfacesOf), front = surfaces.reduce((z, surface) => Math.max(z, surface.bounds.max.z), -Infinity);
  Object.entries(sculpture.ports).forEach(([name, point]) => {
    assert(point.toArray().every(Number.isFinite), `${sculpture.id}.${name} is not finite`);
    const world = point.clone().applyMatrix4(sculpture.group.matrixWorld);
    const hits = rayHits(surfaces, new THREE.Vector3(world.x, world.y, front + 1), new THREE.Vector3(0, 0, -1));
    expect(hits.length > 0, 'port receiving face', `${sculpture.id}.${name} has no actual face behind it`);
    if (hits.length) {
      const clearance = world.z - Math.max(...hits.map(hit => hit.z));
      expect(clearance >= -tolerance && clearance <= .13, 'port front-face seating', `${sculpture.id}.${name} front gap ${clearance}`);
    }
    portChecks++;
  });
});

let samples = 0, fadedDescendants = 0, visibleReject = false, replyMoved = false, maximumPluginGap = 0;
for (let sample = 0; sample <= 384; sample++) {
  const time = sample / 384 * exhibitCycleSeconds; poseAt(time);
  const contact = firstSurfaceContact(door, archTree);
  expect(contact === null, 'door-body/arch surface contact', `t=${time.toFixed(3)}s near ${contact?.toArray().map(value => value.toFixed(5)).join(',')}`);
  expect(pivot.getWorldPosition(new THREE.Vector3()).distanceTo(pivotPosition) < tolerance, 'stationary hinge pivot', `Pivot moves at ${time}`);
  hinges.forEach(hinge => {
    expect(hinge.parent === pivot, 'hinge ownership', `Hinge is not mounted on the door pivot at ${time}`);
    expect(hinge.geometry instanceof THREE.CylinderGeometry, 'hinge cylinder geometry', `The claimed hinge is not the audited cylinder at ${time}`);
    const axis = new THREE.Vector3(0, 1, 0).transformDirection(hinge.matrixWorld), offset = hinge.getWorldPosition(new THREE.Vector3()).sub(pivotPosition);
    expect(axis.clone().cross(pivotAxis).length() < tolerance && offset.cross(pivotAxis).length() < tolerance, 'coaxial hinge', `Hinge leaves its pivot axis at ${time}`);
  });
  expect(unchanged(core.matrixWorld, coreBaseline), 'stationary domain core', `Core moves at ${time}`);
  plugins.forEach((plugin, index) => {
    const pluginContact = firstSurfaceContact(plugin, coreTree);
    expect(pluginContact === null, 'plugin/core motion surface contact', `Plugin ${index} contacts the core at t=${time.toFixed(3)}s near ${pluginContact?.toArray().map(value => value.toFixed(5)).join(',')}`);
    const baseline = pluginBaselines[index].elements, current = plugin.matrixWorld.elements, delta = current[12] - baseline[12], outward = index === 0 ? -delta : delta;
    expect(current.every((value, component) => component === 12 || Math.abs(value - baseline[component]) < tolerance), 'plugin translation axis', `Plugin ${index} changes a nonjoining axis at ${time}`);
    expect(outward >= -tolerance, 'outward plugin path', `Plugin ${index} passes through its core at ${time}`); maximumPluginGap = Math.max(maximumPluginGap, outward);
    if (exhibitAt('business', time).channels.jigsawDetach === 0) expect(unchanged(plugin.matrixWorld, pluginBaselines[index]), 'exact plugin baseline', `Plugin ${index} does not return to the same baseline at ${time}`);
  });
  originals.forEach((original, index) => {
    const baseline = originalIdentity[index];
    expect(original.uuid === baseline.uuid && original.parent === baseline.parent && original.userData.variant === baseline.variant && original.geometry === baseline.geometry && original.material === baseline.material && unchanged(original.matrix, baseline.matrix), 'cached original identity and mount', `Cached original ${index} changes identity or relative placement at ${time}`);
    expect(visible(original), 'cached original retention', `Cached original ${index} disappears at ${time}`);
  });
  if (visible(reply) && reply.getWorldPosition(new THREE.Vector3()).distanceTo(originals[1].getWorldPosition(new THREE.Vector3())) > .6) replyMoved = true;
  const edgePose = exhibitAt('edge', time), nextReject = exhibitAt('edge', Math.min(exhibitCycleSeconds, time + .001)).channels.reject;
  if (edgePose.channels.reject - nextReject > 1e-8) expect(!visible(denied), 'rejected entity reset visibility', `Rejected request reverses while visible at ${time}`);
  if (visible(denied) && edgePose.channels.reject > .99) visibleReject = true;
  for (const parent of [reply, credential]) {
    const opacity = material(parent).opacity;
    if (opacity <= .001 || opacity >= .999) continue;
    parent.traverse(child => {
      if (!(child instanceof THREE.Mesh) || child === parent) return;
      expect(Math.abs(material(child).opacity - opacity) < tolerance, 'descendant fade envelope', `${parent.userData.meaning} child opacity ${material(child).opacity} differs from parent ${opacity} at ${time}`); fadedDescendants++;
    });
  }
  samples++;
}
expect(visibleReject, 'rejection illustration present', 'The rejected request never appears in its rejected position');
expect(replyMoved, 'separate cache reply movement', 'The returned reply never separates from the retained original');
expect(maximumPluginGap > .1, 'extension illustration present', 'The extension contracts never become visibly separated');
expect(fadedDescendants > 20, 'fade samples present', 'Descendant opacity was not checked during real fade intervals');
failures.forEach((failure, key) => console.error(`${key}: ${failure.count} failure(s); first ${failure.first}`));
assert.equal(failures.size, 0, 'Sculpture contact audit failed');
console.log(`Sculpture contacts passed: ${samples} sampled poses; actual door/arch and plugin/core triangle surface checks, two coaxial mounted hinges, stationary core and complementary plugin fit with positive bounded seams, three retained originals and a separate reply, rejection reset and descendant fades; ${portChecks} resting front-face ports. Intended hinge joints are checked separately; this is not a continuous full-scene solid-intersection proof.`);
