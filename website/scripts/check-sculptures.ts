import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeSculptures } from '../src/scripts/sculptures';

const root = new THREE.Group();
const { items, setTheme } = makeSculptures(root);
let poses = 0;
for (const focus of [-1, 0, 1, 2, 3, 4, 5]) {
  for (let step = 0; step <= 24; step++) {
    items.forEach((item, i) => {
      item.action(step / 24, 0);
      item.group.position.z = focus === i ? .7 : 0;
    });
    root.updateMatrixWorld(true);
    const bounds = items.map(item => new THREE.Box3().setFromObject(item.group));
    bounds.forEach((box, i) => {
      assert(!box.isEmpty(), `Empty sculpture ${i}`);
      assert([...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite), `Non-finite sculpture ${i}`);
      bounds.slice(i + 1).forEach((other, j) => assert(!box.intersectsBox(other), `Layers ${i} and ${i + j + 1} overlap at pose ${step}`));
    });
    poses++;
  }
}
for (const [index, item] of items.entries()) {
  item.action(0, 0); root.updateMatrixWorld(true);
  const rest = item.meshes.map(mesh => mesh.matrixWorld.toArray());
  item.action(1, 0); root.updateMatrixWorld(true);
  item.meshes.forEach((mesh, meshIndex) => mesh.matrixWorld.toArray().forEach((value, component) => {
    assert(Math.abs(value - rest[meshIndex][component]) < 1e-6, `Layer ${index} jumps when its automatic loop restarts`);
  }));
}
for (const theme of ['light', 'dark'] as const) {
  setTheme(theme);
  items.forEach(item => item.meshes.forEach(mesh => {
    const material = mesh.material as THREE.MeshStandardMaterial;
    assert(material.color.toArray().every(Number.isFinite));
  }));
}
console.log(`Sculpture bounds and inter-layer clearance passed: ${poses} poses, ${items.reduce((sum, item) => sum + item.meshes.length, 0)} parts, seamless loop endpoints, both themes.`);
