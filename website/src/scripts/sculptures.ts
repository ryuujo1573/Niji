import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { layerEntries } from '../data/sculpture-model';
import { exhibitAt, exhibitCycleSeconds, type ExhibitPose } from '../data/exhibit-motion';
import type { LayerId } from '../data/aspect-flows';

export const palettes = {
  light: { body: '#d1d6cc', face: '#f1f2e9', shade: '#a7b2a0', ink: '#3c503e', accent: '#a0784d', recess: '#6f826d', ground: '#f5f4ee' },
  dark: { body: '#5a6c57', face: '#b6c3a8', shade: '#344a38', ink: '#e1e6d4', accent: '#e2c196', recess: '#22372a', ground: '#17251d' },
};
type Tone = 'body' | 'face' | 'shade' | 'ink' | 'accent' | 'recess';
export type Sculpture = {
  id: LayerId; group: THREE.Group; meshes: THREE.Mesh[]; anchor: THREE.Vector3;
  ports: { entry: THREE.Vector3; work: THREE.Vector3; exit: THREE.Vector3 };
  action: (progress: number, time: number, pose?: ExhibitPose) => void;
};

export function makeSculptures(root: THREE.Group) {
  let current: Sculpture;
  const targets: THREE.Mesh[] = [], items: Sculpture[] = [];
  const labels: { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture; lines: string[]; tone: Tone }[] = [];
  const box = (w: number, h: number, d: number, r = .035) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 3, h / 3, d / 3));
  const material = (tone: Tone) => {
    const m = new THREE.MeshStandardMaterial({ color: palettes.light[tone], roughness: .68, metalness: tone === 'accent' ? .22 : .015, transparent: true });
    m.userData.tone = tone; return m;
  };
  function part(geometry: THREE.BufferGeometry, tone: Tone, at: [number, number, number], parent: THREE.Object3D = current.group, meaning = '') {
    const mesh = new THREE.Mesh(geometry, material(tone)); mesh.position.set(...at);
    mesh.userData.layer = items.length; mesh.userData.meaning = meaning;
    mesh.castShadow = true; mesh.receiveShadow = true;
    parent.add(mesh); current.meshes.push(mesh); targets.push(mesh); return mesh;
  }
  const block = (w: number, h: number, d: number, tone: Tone, at: [number, number, number], parent?: THREE.Object3D, meaning?: string) => part(box(w, h, d), tone, at, parent, meaning);
  const disc = (r: number, h: number, tone: Tone, at: [number, number, number], parent?: THREE.Object3D, meaning?: string) => part(new THREE.CylinderGeometry(r, r, h, 48), tone, at, parent, meaning);
  function ring(r: number, tube: number, tone: Tone, at: [number, number, number], parent?: THREE.Object3D, meaning?: string) {
    const mesh = part(new THREE.TorusGeometry(r, tube, 10, 64), tone, at, parent, meaning); mesh.rotation.x = Math.PI / 2; return mesh;
  }
  function extrude(shape: THREE.Shape, depth: number, bevel = .02) {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSegments: 3, steps: 1, bevelSize: bevel, bevelThickness: bevel, curveSegments: 32 });
    geometry.translate(0, 0, -depth / 2); return geometry;
  }
  function face(w: number, h: number, lines: string[], at: [number, number, number], parent?: THREE.Object3D, tone: Tone = 'ink') {
    if (typeof document === 'undefined') return block(w, h, .002, 'face', at, parent);
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = Math.round(640 * h / w);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
    const mesh = part(new THREE.PlaneGeometry(w, h), 'face', at, parent);
    const m = mesh.material as THREE.MeshStandardMaterial; m.map = texture; m.userData.label = true;
    labels.push({ canvas, texture, lines, tone }); return mesh;
  }
  function begin(id: LayerId, work: [number, number, number], exit = work) {
    const entry = layerEntries.find(layer => layer.id === id)!;
    const group = new THREE.Group(); group.position.y = entry.y; root.add(group);
    current = { id, group, meshes: [], action: () => {}, anchor: new THREE.Vector3(0, .2, .1), ports: { entry: new THREE.Vector3(...work), work: new THREE.Vector3(...work), exit: new THREE.Vector3(...exit) } };
  }
  function reveal(mesh: THREE.Mesh, amount: number) {
    mesh.visible = amount > .001;
    mesh.traverse(object => { if (object instanceof THREE.Mesh) (object.material as THREE.MeshStandardMaterial).opacity *= amount; });
  }
  function mechanism(run: (pose: ExhibitPose) => void) {
    const id = current.id;
    current.action = (p, _time, pose) => run(pose ?? exhibitAt(id, p * exhibitCycleSeconds));
    items.push(current);
  }

  begin('edge', [.7, .14, .35]);
  const globe = new THREE.Group(); globe.position.set(-.65, .19, -.04); current.group.add(globe);
  part(new THREE.SphereGeometry(.48, 56, 36), 'body', [0, 0, 0], globe, 'Public hosts reach the connection boundary');
  ring(.489, .012, 'ink', [0, 0, 0], globe);
  const meridian = ring(.49, .012, 'ink', [0, 0, 0], globe); meridian.rotation.x = 0;
  const meridianB = ring(.491, .012, 'ink', [0, 0, 0], globe); meridianB.rotation.set(0, Math.PI / 2, 0);
  ring(.419, .01, 'shade', [0, .25, 0], globe);
  block(.2, .1, .24, 'shade', [-.65, -.34, -.04]); block(.8, .07, .65, 'body', [-.65, -.43, -.04]);
  const shieldShape = new THREE.Shape(); shieldShape.moveTo(-.48, .52); shieldShape.lineTo(.48, .52); shieldShape.lineTo(.48, .02); shieldShape.quadraticCurveTo(.46, -.35, 0, -.57); shieldShape.quadraticCurveTo(-.46, -.35, -.48, .02); shieldShape.closePath();
  const guard = part(extrude(shieldShape, .13, .035), 'face', [.7, .13, .22], undefined, 'Edge controls filter traffic; identity is established at origin entry');
  const guardPlate = block(.63, .66, .022, 'body', [0, .04, .087], guard);
  for (let i = 0; i < 3; i++) block(.4, .024, .025, 'recess', [0, .22 - i * .12, .023], guardPlate, 'Declared connection and request controls');
  const allowed = part(new THREE.SphereGeometry(.075, 20, 14), 'accent', [.7, .13, 1.18], undefined, 'An admitted request leaves normalized');
  const denied = part(new THREE.OctahedronGeometry(.08), 'ink', [1.23, .35, 1], undefined, 'A rejected request does not enter the origin');
  const check = new THREE.Group(); guard.add(check); check.position.set(0, -.23, .11);
  const c1 = block(.12, .035, .027, 'accent', [-.035, 0, 0], check); c1.rotation.z = -.65;
  const c2 = block(.23, .035, .027, 'accent', [.065, .05, 0], check); c2.rotation.z = .72;
  mechanism(({ channels: c, progress }) => {
    globe.rotation.y = c.approach * .16;
    allowed.position.set(.7 - c.admission * .52, .13 - c.admission * .1, 1.18 - c.approach * .73 + c.admission * .25);
    allowed.scale.setScalar(.8); reveal(allowed, c.entity); reveal(denied, c.entity * (1 - THREE.MathUtils.smoothstep(progress * exhibitCycleSeconds, 3.6, 3.9)));
    denied.position.set(.95 + c.reject * .55, .23 + c.reject * .3, 1 - c.approach * .55 + c.reject * .35);
    check.scale.setScalar(.001 + c.admission * .999);
  });

  begin('cdn', [0, .13, .205]);
  block(3.05, .09, .96, 'shade', [0, -.28, -.02]);
  const drawers: THREE.Group[] = [], copies: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 1.03;
    block(.78, .07, .72, 'body', [x, -.17, -.07]);
    block(.065, .51, .72, 'body', [x - .36, .12, -.07]);
    block(.065, .51, .72, 'body', [x + .36, .12, -.07]);
    block(.65, .51, .055, 'shade', [x, .12, -.4]);
    block(.78, .065, .72, 'face', [x, .41, -.07]);
    const drawer = new THREE.Group(); drawer.position.set(x, 0, 0); current.group.add(drawer); drawer.userData.part = 'cache-drawer'; drawer.userData.variant = i; drawers.push(drawer);
    block(.62, .045, .62, 'shade', [0, -.105, -.015], drawer);
    block(.65, .17, .04, 'body', [0, -.07, .316], drawer);
    block(.2, .025, .04, 'ink', [0, -.07, .357], drawer, 'A matching public variant returns from a nearby copy');
    const paper = block(.49, .43, .025, 'face', [0, .15, .16], drawer); paper.userData.part = 'cache-original'; paper.userData.variant = i; copies.push(paper);
    face(.42, .32, ['PUBLIC', i === 0 ? 'en · 42' : i === 1 ? 'ja · 42' : 'ar · 42'], [0, .01, .015], paper);
  }
  const query = block(.38, .23, .035, 'accent', [0, .13, .95], undefined, 'The cache key selects one copy, not any available document');
  const returned = block(.49, .43, .025, 'face', [0, .15, .2], undefined, 'A separate reply leaves while the stored public copy stays inside');
  face(.42, .32, ['PUBLIC', 'ja · 42'], [0, 0, .015], returned);
  mechanism(({ channels: c }) => {
    drawers.forEach((drawer, i) => drawer.position.z = i === 1 ? c.cacheCopy * .29 : 0);
    returned.position.set(-c.cacheReturn * .74, .15 + c.cacheCopy * .08, .2 + c.cacheCopy * .38 + c.cacheReturn * .5);
    reveal(returned, c.entity * c.cacheCopy);
    query.position.set(-.58 * c.cacheReturn, .13 + c.cacheReturn * .05, .95 - c.cacheLookup * .5 + c.cacheReturn * .7);
    query.scale.setScalar(.8); reveal(query, c.entity * (1 - c.cacheCopy));
  });

  begin('gateway', [1.13, .12, .366]);
  const arch = new THREE.Shape(); arch.moveTo(-.84, -.45); arch.lineTo(-.84, .26); arch.absarc(0, .26, .84, Math.PI, 0, true); arch.lineTo(.84, -.45); arch.lineTo(.58, -.45); arch.lineTo(.58, .26); arch.absarc(0, .26, .58, 0, Math.PI, false); arch.lineTo(-.58, -.45); arch.closePath();
  const archMesh = part(extrude(arch, .32, .028), 'body', [0, .03, 0]); archMesh.userData.part = 'gateway-arch';
  block(2.08, .13, .84, 'face', [.08, -.49, .08]);
  block(1.65, .09, .33, 'shade', [0, -.6, .49]);
  block(1.36, .07, .3, 'body', [0, -.68, .72]);
  const doorPivot = new THREE.Group(); doorPivot.position.set(-.5, -.05, .2); current.group.add(doorPivot); doorPivot.userData.part = 'gateway-door-pivot';
  const doorShape = new THREE.Shape(); doorShape.moveTo(0, -.34); doorShape.lineTo(0, .3); doorShape.absarc(.5, .3, .5, Math.PI, 0, true); doorShape.lineTo(1, -.34); doorShape.closePath();
  const door = part(extrude(doorShape, .08, .012), 'shade', [0, 0, 0], doorPivot, 'The origin threshold opens only after entry identity is verified');
  door.userData.part = 'gateway-door';
  for (const y of [-.23, .39]) {
    disc(.05, .16, 'ink', [0, y, 0], doorPivot, 'A real hinge carries the door');
    block(.14, .12, .03, 'ink', [-.57, y - .05, .205], undefined, 'The hinge leaf mounts on the fixed jamb');
  }
  const latch = block(.14, .055, .06, 'ink', [.97, .07, .07], door);
  ring(.12, .022, 'accent', [.63, .29, .064], door).rotation.x = 0;
  block(.045, .24, .045, 'accent', [.63, .075, .064], door);
  block(.13, .035, .045, 'accent', [.67, -.005, .064], door);
  block(.1, .03, .045, 'accent', [.66, -.08, .064], door);
  block(.47, .67, .16, 'ink', [1.13, .12, .23], undefined, 'The OIDC/session reader establishes verified actor context');
  block(.39, .55, .024, 'face', [1.13, .12, .325]);
  block(.28, .035, .025, 'recess', [1.13, -.025, .351]);
  const credential = new THREE.Group(); current.group.add(credential); credential.position.set(1.13, .31, .79);
  const passCard = block(.3, .37, .025, 'accent', [0, 0, 0], credential, 'Identity is a verified credential, not permission to every resource');
  disc(.046, .012, 'face', [0, .075, .022], passCard).rotation.x = Math.PI / 2;
  block(.11, .06, .012, 'face', [0, -.035, .023], passCard);
  const actor = part(new THREE.SphereGeometry(.095, 20, 14), 'face', [0, -.22, 1.04], undefined, 'A verified request crosses the open threshold');
  mechanism(({ channels: c }) => {
    credential.position.z = .79 - c.identity * .414;
    credential.position.y = .31 - c.identity * .2;
    latch.position.x = .97 - c.key * .12;
    doorPivot.rotation.y = -c.door * 1.43;
    actor.position.set(0, -.22, 1.04 - c.pass * 1.53);
    actor.scale.setScalar(.9); reveal(actor, c.entity);
    credential.visible = c.entity > .001; credential.children.forEach(child => { if (child instanceof THREE.Mesh) reveal(child, c.entity); });
  });

  begin('experience', [-.3, .18, .2]);
  const page = new THREE.Group(); current.group.add(page);
  block(2.1, 1.25, .18, 'body', [-.3, .14, -.04], page, 'One frame owns the page document');
  block(1.94, 1.09, .026, 'recess', [-.3, .15, .063], page);
  block(1.86, 1.01, .018, 'face', [-.3, .15, .086], page);
  block(1.85, .11, .024, 'shade', [-.3, .6, .112], page);
  for (let i = 0; i < 3; i++) part(new THREE.SphereGeometry(.024, 14, 10), 'ink', [-1.11 + i * .095, .6, .133], page);
  const content: THREE.Mesh[] = [];
  content.push(block(.67, .57, .035, 'body', [-.79, .08, .118], page, 'A browser fragment docks inside the document owner'));
  content.push(block(.83, .23, .035, 'shade', [.05, .24, .118], page));
  content.push(block(.83, .23, .035, 'body', [.05, -.1, .118], page));
  face(.55, .43, ['FC', 'hero@42'], [0, 0, .021], content[0]);
  face(.7, .14, ['content@42'], [0, 0, .021], content[1]);
  block(.38, .18, .04, 'shade', [-.3, -.55, -.03]); block(1.15, .07, .58, 'body', [-.3, -.67, .03]);
  block(.69, 1.13, .12, 'ink', [1.13, -.03, .31]);
  block(.57, .95, .023, 'face', [1.13, -.025, .383]);
  block(.15, .025, .014, 'shade', [1.13, .43, .404]);
  const phoneContent = [block(.44, .35, .025, 'body', [1.13, .17, .412]), block(.44, .15, .025, 'shade', [1.13, -.12, .412])];
  const cursorShape = new THREE.Shape(); cursorShape.moveTo(0, 0); cursorShape.lineTo(0, -.24); cursorShape.lineTo(.08, -.17); cursorShape.lineTo(.13, -.28); cursorShape.lineTo(.17, -.26); cursorShape.lineTo(.12, -.15); cursorShape.lineTo(.23, -.15); cursorShape.closePath();
  const cursor = part(extrude(cursorShape, .026, .004), 'accent', [.52, -.15, .3]);
  mechanism(({ channels: c }) => {
    content.forEach((card, i) => { card.position.z = .118 + c.uxFragments * (.19 + i * .05); card.scale.setScalar(.86 + c.uxCompose * .14); });
    phoneContent.forEach(card => card.scale.x = .72 + c.uxCompose * .28);
    cursor.position.x = .52 - c.uxCompose * .18; cursor.position.y = -.15 + c.uxCompose * .08;
  });

  begin('business', [0, 0, .17]);
  function puzzle(left: boolean, right: boolean) {
    const s = new THREE.Shape(); s.moveTo(-.47, -.44); s.lineTo(.47, -.44); s.lineTo(.47, -.13);
    if (right) s.bezierCurveTo(.83, -.29, .83, .29, .47, .13); else s.lineTo(.47, .13);
    s.lineTo(.47, .44); s.lineTo(-.47, .44); s.lineTo(-.47, left ? .18 : .13);
    if (left) s.bezierCurveTo(-.08, .32, -.08, -.32, -.47, -.18); else s.lineTo(-.47, -.13);
    s.closePath(); return extrude(s, .2, .006);
  }
  const pieces: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const piece = part(puzzle(i > 0, i < 2), i === 1 ? 'face' : 'body', [(i - 1) * .97, 0, 0], undefined, i === 1 ? 'The domain core retains its invariants' : 'An extension joins through a matching capability contract'); pieces.push(piece);
    face(.55, i === 1 ? .24 : .35, [i === 1 ? 'CORE' : i === 0 ? 'CONTENT' : 'RELEASE', i === 1 ? 'invariants' : 'extension'], [0, i === 1 ? .22 : .11, .116], piece);
    block(.31, .035, .02, i === 1 ? 'accent' : 'recess', [0, -.2, .12], piece);
  }
  const invariant = ring(.1, .018, 'accent', [0, -.1, .14]); invariant.rotation.x = 0;
  block(.14, .1, .04, 'accent', [0, -.16, .15]);
  const result = block(.39, .19, .03, 'face', [0, -.33, .37], undefined, 'The core releases a result after the extension contracts fit');
  mechanism(({ channels: c }) => {
    pieces.forEach((piece, i) => { piece.position.x = (i - 1) * (.97 + c.jigsawDetach * .32); });
    invariant.rotation.z = c.jigsawCommit * Math.PI / 2;
    result.position.z = .22 + c.jigsawCommit * .43; reveal(result, c.entity * c.jigsawCommit);
  });

  begin('runtime', [-.68, .01, .46], [.75, -.03, .58]);
  block(3.2, .16, 1.5, 'shade', [0, -.42, 0]); block(2.94, .08, 1.3, 'body', [0, -.28, 0]);
  block(.74, .23, 1.12, 'shade', [-.87, -.615, .01]); block(.74, .23, 1.12, 'shade', [.87, -.615, .01]);
  block(1.11, .4, .9, 'body', [-.69, -.04, -.06], undefined, 'A workload executes on explicitly bound compute');
  block(.95, .045, .74, 'face', [-.69, .1825, -.06]);
  for (let i = 0; i < 3; i++) block(.18, .065, .4, 'shade', [-.97 + i * .28, .2375, -.06]);
  block(.9, .27, .035, 'ink', [-.69, -.025, .407]);
  for (let i = 0; i < 3; i++) block(.33, .026, .024, 'recess', [-.85, .055 - i * .072, .438]);
  const status = disc(.034, .02, 'accent', [-.37, -.025, .446]); status.rotation.x = Math.PI / 2;
  disc(.48, .43, 'body', [.75, -.035, .06], undefined, 'A separate durable store retains the completed record');
  disc(.49, .065, 'face', [.75, .216, .06]);
  ring(.478, .012, 'shade', [.75, -.08, .06]); ring(.35, .011, 'ink', [.75, .254, .06]);
  block(.45, .22, .03, 'recess', [.75, -.035, .552]);
  const stored = block(.32, .15, .025, 'face', [.75, -.035, .8], undefined, 'The record seats in the storage socket after execution');
  const work = block(.21, .1, .025, 'accent', [-1.12, -.02, .58], undefined, 'One work item enters the compute slot');
  mechanism(({ channels: c }) => {
    work.position.x = -1.12 + c.runtimeExecute * .42; work.position.z = .58 - c.runtimeExecute * .117;
    status.scale.setScalar(.45 + c.runtimeExecute * .55);
    stored.position.z = .8 - c.runtimePersist * .225;
    reveal(stored, c.entity * c.runtimeExecute); reveal(work, c.entity);
  });

  function setTheme(theme: 'light' | 'dark') {
    items.forEach(item => item.meshes.forEach(mesh => {
      const m = mesh.material as THREE.MeshStandardMaterial;
      m.color.set(palettes[theme][m.userData.label ? 'face' : m.userData.tone as Tone]); m.userData.baseColor = m.color.clone();
    }));
    labels.forEach(({ canvas, texture, lines, tone }) => {
      const context = canvas.getContext('2d')!; context.fillStyle = palettes[theme].face; context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = palettes[theme][tone]; context.textAlign = 'center'; context.textBaseline = 'middle';
      lines.forEach((line, index) => { context.font = `${index ? 40 : 56}px sans-serif`; context.fillText(line, 320, canvas.height * (.3 + index * .4), 580); }); texture.needsUpdate = true;
    });
  }
  setTheme('light');
  return { items, targets, setTheme, dispose: () => labels.forEach(({ texture }) => texture.dispose()) };
}
