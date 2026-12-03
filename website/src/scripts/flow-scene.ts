import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { aspectFlows, ports, type Endpoint, type FlowStep, type PortId } from '../data/aspect-flows';
import { entityFrame, entityRecords } from '../data/entity-model';
import { layerEntries } from '../data/sculpture-model';
import { palettes } from './sculptures';

type Contacts = { entry: THREE.Vector3; work: THREE.Vector3; exit: THREE.Vector3 };
type FlowSculpture = { group: THREE.Group; ports: Contacts };
type Phase = 'arriving' | 'working' | 'released';
type Station = { group: THREE.Group; ports: Contacts };
type Label = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; texture: THREE.CanvasTexture };

const ease = (value: number, start: number, end: number) => {
  const p = THREE.MathUtils.clamp((value - start) / (end - start), 0, 1);
  return p * p * (3 - 2 * p);
};

export const flowTransformAt = (step?: FlowStep) => step?.effect === 'commit' ? .9 : .64;

export function flowBeatAt(progress: number, still = false, transformAt = .64) {
  const p = still ? 1 : THREE.MathUtils.clamp(progress, 0, 1);
  return {
    progress: p,
    phase: (p < .46 ? 'arriving' : p < Math.max(.74, transformAt) ? 'working' : 'released') as Phase,
    transformed: p >= transformAt,
    arrival: ease(p, 0, .36),
    seating: ease(p, .36, .46),
    operation: ease(p, .46, .64),
    release: ease(p, .74, .9),
  };
}

export function flowTransitCurve(from: THREE.Vector3, to: THREE.Vector3, clearance = .8) {
  const front = Math.max(from.z, to.z) + clearance;
  return new THREE.CubicBezierCurve3(from.clone(), new THREE.Vector3(from.x, from.y, front), new THREE.Vector3(to.x, to.y, front), to.clone());
}

export function makeFlowScene(root: THREE.Group, items: readonly FlowSculpture[]) {
  const group = new THREE.Group(); root.add(group);
  const packet = new THREE.Group(); packet.userData.role = 'flow-entity'; group.add(packet);
  const variants = Array.from({ length: 5 }, () => { const variant = new THREE.Group(); packet.add(variant); return variant; });
  const materials = {
    paper: new THREE.MeshStandardMaterial({ color: palettes.light.face, roughness: .78 }),
    body: new THREE.MeshStandardMaterial({ color: palettes.light.body, roughness: .75 }),
    shade: new THREE.MeshStandardMaterial({ color: palettes.light.shade, roughness: .8 }),
    ink: new THREE.MeshStandardMaterial({ color: palettes.light.ink, roughness: .7 }),
    accent: new THREE.MeshStandardMaterial({ color: palettes.light.accent, roughness: .5, metalness: .15 }),
  };
  type Tone = keyof typeof materials;
  const geometries = new Map<string, THREE.BufferGeometry>();
  function solid(geometry: THREE.BufferGeometry, tone: Tone, parent: THREE.Object3D, at: [number, number, number] = [0, 0, 0]) {
    const object = new THREE.Mesh(geometry, materials[tone]); object.position.set(...at); parent.add(object); return object;
  }
  function box(w: number, h: number, d: number, tone: Tone, parent: THREE.Object3D, at: [number, number, number] = [0, 0, 0]) {
    const key = `box:${w}:${h}:${d}`;
    if (!geometries.has(key)) geometries.set(key, new RoundedBoxGeometry(w, h, d, 2, Math.min(.025, w / 4, h / 4, d / 4)));
    return solid(geometries.get(key)!, tone, parent, at);
  }
  function disc(radius: number, depth: number, tone: Tone, parent: THREE.Object3D, at: [number, number, number], front = true) {
    const key = `disc:${radius}:${depth}`;
    if (!geometries.has(key)) geometries.set(key, new THREE.CylinderGeometry(radius, radius, depth, 40));
    const part = solid(geometries.get(key)!, tone, parent, at); if (front) part.rotation.x = Math.PI / 2; return part;
  }
  function ball(radius: number, tone: Tone, parent: THREE.Object3D, at: [number, number, number]) {
    const key = `ball:${radius}`;
    if (!geometries.has(key)) geometries.set(key, new THREE.SphereGeometry(radius, 24, 16));
    return solid(geometries.get(key)!, tone, parent, at);
  }
  function ring(radius: number, tube: number, tone: Tone, parent: THREE.Object3D, at: [number, number, number]) {
    const key = `ring:${radius}:${tube}`;
    if (!geometries.has(key)) geometries.set(key, new THREE.TorusGeometry(radius, tube, 8, 48));
    return solid(geometries.get(key)!, tone, parent, at);
  }
  function label(width: number, height: number): Label {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
    return { canvas, context: canvas.getContext('2d')!, texture };
  }
  const labels = [label(768, 960), label(768, 960)], receipts = [label(512, 320), label(512, 320)];
  const faceMaterial = new THREE.MeshBasicMaterial({ map: labels[0].texture, transparent: true });
  const receiptMaterial = new THREE.MeshBasicMaterial({ map: receipts[0].texture, transparent: true });
  const inputWitness = new THREE.Group(); inputWitness.userData.role = 'input-witness'; group.add(inputWitness);
  const witnessPaper = new THREE.MeshStandardMaterial({ color: palettes.light.face, roughness: .78, transparent: true });
  const witnessFace = new THREE.MeshBasicMaterial({ map: labels[0].texture, transparent: true });
  const witnessBody = new THREE.Mesh(new RoundedBoxGeometry(.56, .66, .04, 2, .01), witnessPaper); inputWitness.add(witnessBody);
  const witnessDisplay = new THREE.Mesh(new THREE.PlaneGeometry(.49, .58), witnessFace); witnessDisplay.position.z = .0215; inputWitness.add(witnessDisplay);
  function face(parent: THREE.Object3D, width: number, height: number, at: [number, number, number], receipt = false) {
    const object = new THREE.Mesh(new THREE.PlaneGeometry(width, height), receipt ? receiptMaterial : faceMaterial);
    object.position.set(...at); parent.add(object); return object;
  }
  const identityFaces: { label: Label; material: THREE.MeshBasicMaterial; mesh: THREE.Mesh }[] = [];
  let identityTheme = '';
  function identityFace(parent: THREE.Object3D, width: number, height: number, at: [number, number, number], title: string, rows: [string, string][]) {
    const target = label(512, 576), context = target.context;
    context.clearRect(0, 0, 512, 576); context.fillStyle = '#ffffff'; context.textBaseline = 'top';
    fitText(context, title, 20, 20, 472, 29, 600);
    rows.forEach(([name, value], index) => { const y = 92 + index * 152; fitText(context, name, 20, y, 472, 24); fitText(context, value, 20, y + 42, 472, 39); });
    target.texture.needsUpdate = true;
    const material = new THREE.MeshBasicMaterial({ map: target.texture, color: palettes.light.ink, transparent: true });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material); mesh.position.set(...at); parent.add(mesh);
    identityFaces.push({ label: target, material, mesh }); return mesh;
  }
  function sheet(parent: THREE.Object3D, at: [number, number, number] = [0, 0, 0], width = .59, height = .7, depth = .065) {
    return box(width, height, depth, 'paper', parent, at);
  }

  sheet(variants[0], [-.01, 0, -.05], .56, .7, .025);
  sheet(variants[0], [-.01, 0, -.02], .56, .7, .025);
  sheet(variants[0], [0, 0, .01], .58, .7, .025);
  box(.045, .7, .09, 'shade', variants[0], [-.3125, 0, -.02]);
  const catalogTab = box(.14, .075, .025, 'accent', variants[0], [.13, .3875, .01]);
  face(variants[0], .51, .61, [0, 0, .024]);

  const spanReceipts: THREE.Group[] = [];
  const spanRecords = Object.values(entityRecords).filter(record => record.type === 'span').map(record => ({ spanId: record.id, parentSpanId: record.fields.parent === 'none' ? 'root' : record.fields.parent, traceId: record.fields.trace }));
  for (let i = 0; i < 6; i++) {
    const receipt = new THREE.Group(); receipt.position.set((i - 2.5) * .075, (i - 2.5) * -.055, (i - 2.5) * .05); variants[1].add(receipt); spanReceipts.push(receipt);
    const record = spanRecords[5 - i]; receipt.userData.entity = { type: 'Span', ...record };
    sheet(receipt, [0, 0, 0], .46, .52, .04); ring(.029, .009, 'accent', receipt, [-.17, .21, .029]);
    identityFace(receipt, .40, .45, [0, -.01, .0215], 'SPAN', [['id', record.spanId], ['parent', record.parentSpanId], ['trace', record.traceId]]);
  }
  const receiptPositions = spanReceipts.map(receipt => receipt.position.clone());
  const spanLinks = spanReceipts.slice(1).map((receipt, index) => {
    const from = spanReceipts[index].position.clone().add(new THREE.Vector3(-.141, .21, .029));
    const to = receipt.position.clone().add(new THREE.Vector3(-.141, .21, .029));
    const tether = solid(new THREE.TubeGeometry(flowTransitCurve(from, to, .11), 16, .009, 6, false), 'accent', variants[1]);
    tether.userData.relationship = { type: 'parent-span', child: spanReceipts[index].userData.entity.spanId, parent: receipt.userData.entity.spanId }; return tether;
  });
  const observedReply = new THREE.Group(); packet.add(observedReply);
  sheet(observedReply, [0, 0, -.1125]); face(observedReply, .51, .59, [0, 0, -.0785]);

  sheet(variants[2]); face(variants[2], .51, .59, [0, .025, .034]);
  const approvalSeal = new THREE.Group(); approvalSeal.position.set(.16, -.22, .05); variants[2].add(approvalSeal);
  disc(.105, .035, 'accent', approvalSeal, [0, 0, 0]); ring(.062, .008, 'paper', approvalSeal, [0, 0, .0255]);
  const approvalRecord = entityRecords['approval-042'];
  const changeId = approvalRecord.fields.change, baseRevisionId = approvalRecord.fields.revision, changeDigest = approvalRecord.fields.digest;
  const approvalCertificate = new THREE.Group(); variants[2].add(approvalCertificate);
  approvalCertificate.userData.entity = { id: approvalRecord.id, type: 'Approval', changeId, baseRevisionId, changeDigest };
  sheet(approvalCertificate, [.34, .20, .0675], .39, .28);
  box(.06, .175, .025, 'paper', approvalCertificate, [.16, -.0275, .045]);
  identityFace(approvalCertificate, .345, .235, [.34, .20, .1015], 'APPROVAL', [['change', changeId], ['base revision', baseRevisionId], ['digest', changeDigest]]);
  const auditReceipt = new THREE.Group(); variants[2].add(auditReceipt);
  auditReceipt.userData.entity = { id: 'audit-043', type: 'AuditEvent', changeId };
  sheet(auditReceipt, [-.07, -.405, .065], .45, .25); face(auditReceipt, .4, .21, [-.07, -.405, .099], true);

  sheet(variants[3], [0, 0, -.015], .51, .63); face(variants[3], .44, .54, [0, 0, .019]);
  const sleeve = new THREE.Group(); variants[3].add(sleeve);
  const sleeveLeft = box(.065, .74, .13, 'shade', sleeve, [-.295, 0, 0]);
  const sleeveRight = box(.065, .74, .13, 'shade', sleeve, [.295, 0, 0]);
  box(.525, .065, .13, 'shade', sleeve, [0, -.3475, 0]);
  const sleeveLatch = box(.525, .065, .13, 'body', sleeve, [0, .3475, 0]);
  const tenantKey = new THREE.Shape(); tenantKey.moveTo(-.23, .049); tenantKey.lineTo(-.11, .049); tenantKey.lineTo(-.11, -.031); tenantKey.lineTo(-.1225, -.031); tenantKey.lineTo(-.1225, -.0875); tenantKey.lineTo(-.1575, -.0875); tenantKey.lineTo(-.1575, -.031); tenantKey.lineTo(-.1825, -.031); tenantKey.lineTo(-.1825, -.0575); tenantKey.lineTo(-.2175, -.0575); tenantKey.lineTo(-.2175, -.031); tenantKey.lineTo(-.23, -.031); tenantKey.closePath();
  solid(new THREE.ExtrudeGeometry(tenantKey, { depth: .025, bevelEnabled: false, steps: 1 }), 'accent', sleeveLatch, [0, 0, .065]);
  const membershipRecord = entityRecords['membership-7-acme'];
  const memberActorId = membershipRecord.fields.actor, memberTenantId = membershipRecord.fields.tenant;
  const membershipToken = new THREE.Group(); membershipToken.userData.entity = { id: membershipRecord.id, type: 'Membership', actorId: memberActorId, tenantId: memberTenantId }; group.add(membershipToken);
  sheet(membershipToken, [0, 0, 0], .36, .40, .04);
  ring(.025, .008, 'shade', membershipToken, [-.13, .155, .028]);
  identityFace(membershipToken, .31, .33, [0, -.015, .0215], 'MEMBERSHIP', [['actor', memberActorId], ['tenant', memberTenantId]]);

  const addressCard = new THREE.Group(); variants[4].add(addressCard);
  sheet(addressCard); face(addressCard, .51, .59, [0, -.015, .034]);
  for (let i = 0; i < 3; i++) box(.11, .075, .035, i === 1 ? 'accent' : 'shade', addressCard, [-.17 + i * .17, .3875, 0]);
  const typedCall = new THREE.Group(); variants[4].add(typedCall);
  const leftPlug = new THREE.Group(), rightPlug = new THREE.Group(); typedCall.add(leftPlug, rightPlug);
  box(.29, .28, .16, 'shade', leftPlug, [-.205, -.235, 0]);
  box(.29, .28, .16, 'body', rightPlug, [.205, -.235, 0]);
  for (let i = 0; i < 3; i++) box(.12, .035, .055, 'accent', leftPlug, [0, -.32 + i * .085, 0]);
  box(.58, .5, .065, 'paper', rightPlug, [.025, .155, -.01]); face(rightPlug, .51, .43, [.025, .155, .024]);

  const stations = {} as Record<PortId, Station>;
  function station(id: PortId, work: [number, number, number]) {
    const assembly = new THREE.Group(); assembly.position.set(ports[id].x, ports[id].y, .05); group.add(assembly);
    const contact = new THREE.Vector3(...work);
    stations[id] = { group: assembly, ports: { entry: contact.clone(), work: contact, exit: contact.clone() } };
    assembly.userData.endpoint = id; assembly.userData.contacts = stations[id].ports;
    box(.94, .10, .58, 'shade', assembly, [0, -.45, .015]); return assembly;
  }
  const collector = station('collector', [0, .055, .3225]);
  box(.8, .64, .075, 'body', collector, [0, -.015, .06]);
  box(.075, .16, .51, 'shade', collector, [-.43, -.32, .18]); box(.075, .16, .51, 'shade', collector, [.43, -.32, .18]);
  for (let i = 0; i < 3; i++) sheet(collector, [-.06 + i * .035, .015 + i * .014, .14 + i * .075], .60, .51);
  box(.86, .075, .075, 'body', collector, [0, -.36, .43]);

  const iam = station('iam', [0, .02, .189]);
  box(.79, .78, .25, 'body', iam, [0, 0, 0]); box(.62, .59, .025, 'paper', iam, [0, .045, .138]); box(.48, .065, .018, 'ink', iam, [0, -.17, .161]);
  const shieldShape = new THREE.Shape(); shieldShape.moveTo(-.12, .13); shieldShape.lineTo(.12, .13); shieldShape.lineTo(.12, -.02); shieldShape.quadraticCurveTo(.1, -.12, 0, -.18); shieldShape.quadraticCurveTo(-.1, -.12, -.12, -.02); shieldShape.closePath();
  solid(new THREE.ExtrudeGeometry(shieldShape, { depth: .018, bevelEnabled: true, bevelSize: .009, bevelThickness: .009, bevelSegments: 2, steps: 1 }), 'accent', iam, [0, .14, .154]);

  const approver = station('approver', [.04, -.01, .1625]);
  box(.65, .66, .065, 'body', approver, [.04, -.01, .13]); box(.20, .31, .18, 'body', approver, [-.57, -.24, .01]);
  disc(.056, .105, 'shade', approver, [-.57, -.035, .01], false); ball(.135, 'paper', approver, [-.57, .14, .01]);
  const shoulder = new THREE.Vector3(-.50, -.1, .065), elbow = new THREE.Vector3(-.52, -.12, .68);
  ball(.055, 'body', approver, shoulder.toArray() as [number, number, number]); ball(.05, 'body', approver, elbow.toArray() as [number, number, number]);
  const armGeometry = new THREE.CylinderGeometry(.034, .034, 1, 16);
  const upperArm = solid(armGeometry, 'body', approver), forearm = solid(armGeometry, 'body', approver);
  const hand = ball(.055, 'paper', approver, [.20, -.23, .51]);
  const stamp = new THREE.Group(); approver.add(stamp);
  disc(.115, .045, 'accent', stamp, [0, 0, 0]); disc(.052, .17, 'shade', stamp, [0, 0, .1075]); disc(.09, .055, 'body', stamp, [0, 0, .22]);
  const armMidpoint = new THREE.Vector3(), armDirection = new THREE.Vector3(), handPosition = new THREE.Vector3();
  function armBetween(object: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) {
    object.position.copy(armMidpoint.copy(from).add(to).multiplyScalar(.5)); armDirection.subVectors(to, from); object.scale.y = armDirection.length();
    object.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, armDirection.normalize());
  }
  armBetween(upperArm, shoulder, elbow);

  const registry = station('registry', [0, .055, .3125]);
  box(.86, .69, .28, 'body', registry, [0, -.015, .01]); box(.73, .54, .03, 'shade', registry, [0, .015, .165]);
  for (let i = 0; i < 3; i++) {
    sheet(registry, [(i - 1) * .045, -.02 + i * .025, .19 + i * .045], .61, .43);
    box(.15, .075, .035, i === 1 ? 'accent' : 'shade', registry, [-.19 + i * .19, .245 + i * .025, .2 + i * .045]);
  }
  box(.86, .07, .14, 'body', registry, [0, -.36, .20]);

  let currentStep: FlowStep | undefined, currentLens = -1, currentIndex = 0, currentTheme: 'light' | 'dark' = 'light';
  let beforeFields: Record<string, string> = {}, afterFields: Record<string, string> = {};
  let beforeApproval = false, afterApproval = false, beforeAudit = false, afterAudit = false, beforeScope = false, afterScope = false;
  let transformed = false, painted = false, discovery = false, activePort: PortId | undefined;
  const packetPosition = new THREE.Vector3(), workPosition = new THREE.Vector3(), entryPosition = new THREE.Vector3(), exitPosition = new THREE.Vector3(), portPosition = new THREE.Vector3(), focus = new THREE.Vector3();
  let transit = new THREE.CurvePath<THREE.Vector3>();
  let seating = flowTransitCurve(new THREE.Vector3(), new THREE.Vector3(), 0), release = flowTransitCurve(new THREE.Vector3(), new THREE.Vector3(), 0);
  function contact(id: Endpoint, kind: keyof Contacts) {
    const layerIndex = layerEntries.findIndex(layer => layer.id === id);
    const owner = layerIndex >= 0 ? items[layerIndex] : stations[id as PortId]; owner.group.updateMatrix();
    const back = currentLens === 0 ? .065 : currentLens === 1 ? .1475 : currentLens === 3 ? .067 : currentLens === 4 && !discovery ? .083 : .035;
    return owner.ports[kind].clone().applyMatrix4(owner.group.matrix).add(new THREE.Vector3(0, 0, back));
  }
  function fitText(context: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, size: number, weight = 500) {
    let font = size; context.font = `${weight} ${font}px sans-serif`;
    while (font > 22 && context.measureText(text).width > maxWidth) { font--; context.font = `${weight} ${font}px sans-serif`; }
    context.fillText(text, x, y, maxWidth);
  }
  function drawLabel(target: Label, fields: Record<string, string>, after: boolean, small = false) {
    const { canvas, context } = target, palette = palettes[currentTheme];
    context.clearRect(0, 0, canvas.width, canvas.height); context.save(); context.beginPath(); context.roundRect(0, 0, canvas.width, canvas.height, 20); context.clip();
    context.fillStyle = palette.face; context.fillRect(0, 0, canvas.width, canvas.height); context.fillStyle = palette.ink; context.textBaseline = 'top';
    if (small) {
      fitText(context, 'AUDIT RECEIPT', 24, 22, canvas.width - 48, 28, 600);
      const audit = entityRecords['audit-043'];
      fitText(context, audit.id, 24, 85, canvas.width - 48, 37);
      fitText(context, audit.fields.decision, 24, 155, canvas.width - 48, 31); fitText(context, audit.fields.revision, 24, 235, canvas.width - 48, 31);
    } else {
      const frame = entityFrame(currentLens, currentIndex, after);
      fitText(context, frame.record.type.toUpperCase(), 30, 20, canvas.width - 60, 31, 600);
      fitText(context, frame.record.id, 30, 65, canvas.width - 60, 29);
      context.fillStyle = palette.shade; context.fillRect(30, 112, canvas.width - 60, 2);
      Object.entries(fields).slice(0, 3).forEach(([name, value], index) => {
        const top = 147 + index * 233; context.fillStyle = palette.ink; fitText(context, name, 32, top, canvas.width - 64, 31);
        context.fillStyle = after && beforeFields[name] !== value ? palette.accent : palette.ink; fitText(context, value, 32, top + 66, canvas.width - 64, 49);
      });
      context.fillStyle = palette.ink; fitText(context, frame.relation, 32, 860, canvas.width - 64, 27);
    }
    context.restore(); target.texture.needsUpdate = true;
  }
  function setStep(lens: number, step: FlowStep | undefined, theme: 'light' | 'dark', index: number) {
    group.visible = lens >= 0 && !!step;
    if (!step || lens < 0) return;
    if (currentStep === step && currentLens === lens && currentTheme === theme && currentIndex === index) return;
    currentStep = step; currentLens = lens; currentTheme = theme; currentIndex = index;
    const palette = palettes[theme];
    materials.paper.color.set(palette.face); materials.body.color.set(palette.body); materials.shade.color.set(palette.shade); materials.ink.color.set(palette.ink); materials.accent.color.set(palette.accent);
    variants.forEach((variant, i) => variant.visible = i === lens);
    const history = aspectFlows[lens].steps.slice(0, index); beforeFields = entityFrame(lens, index, false).fields; afterFields = entityFrame(lens, index, true).fields;
    beforeApproval = history.some(item => !!item.fields.approval); afterApproval = beforeApproval || !!step.fields.approval;
    beforeAudit = history.some(item => !!item.fields.audit); afterAudit = beforeAudit || !!step.fields.audit;
    beforeScope = history.some(item => item.fields.membership === 'verified'); afterScope = beforeScope || step.fields.membership === 'verified';
    discovery = lens === 4 && (step.kind === 'control' || !!step.fields.plane); addressCard.visible = discovery; typedCall.visible = !discovery;
    const activePorts = step.route.filter(id => id in stations) as PortId[];
    Object.entries(stations).forEach(([id, value]) => value.group.visible = activePorts.includes(id as PortId)); activePort = activePorts.at(-1);
    const route = step.route.length ? step.route : [step.at], target = route.at(-1)!;
    entryPosition.copy(contact(target, 'entry')); workPosition.copy(contact(target, 'work')); exitPosition.copy(target === 'runtime' && flowTransformAt(step) < .9 ? workPosition : contact(target, 'exit'));
    transit = new THREE.CurvePath<THREE.Vector3>(); let previous = contact(route[0], route.length > 1 ? 'exit' : 'entry');
    if (route.length === 1) transit.add(flowTransitCurve(previous.clone().add(new THREE.Vector3(-.42, .18, .9)), entryPosition, .24));
    else route.slice(1).forEach((id, routeIndex) => {
      const next = contact(id, 'entry'); transit.add(flowTransitCurve(previous, next));
      if (routeIndex < route.length - 2) {
        const out = contact(id, 'exit'); if (next.distanceTo(out) > .001) transit.add(flowTransitCurve(next, out, .2)); previous = out;
      } else previous = next;
    });
    seating = flowTransitCurve(entryPosition, workPosition, entryPosition.distanceTo(workPosition) > .001 ? .13 : 0);
    release = flowTransitCurve(workPosition, exitPosition, workPosition.distanceTo(exitPosition) > .001 ? .13 : 0);
    labels.forEach((targetLabel, i) => drawLabel(targetLabel, i === 0 ? beforeFields : afterFields, i === 1));
    receipts.forEach((targetLabel, i) => drawLabel(targetLabel, i === 0 ? beforeFields : afterFields, i === 1, true)); transformed = false; painted = false;
  }
  function update(progress: number, still: boolean) {
    const beat = flowBeatAt(progress, still, flowTransformAt(currentStep));
    if (!currentStep || currentLens < 0) return { packet: packetPosition, port: null, portId: undefined, focus, phase: beat.phase, transformed: beat.transformed };
    if (identityTheme !== currentTheme) { identityTheme = currentTheme; identityFaces.forEach(item => item.material.color.set(palettes[currentTheme].ink)); witnessPaper.color.set(palettes[currentTheme].face); }
    const inputRecord = entityFrame(currentLens, currentIndex, false).record, outputRecord = entityFrame(currentLens, currentIndex, true).record;
    const witnessAmount = ease(beat.progress, .56, .64);
    inputWitness.visible = (currentLens !== 1 || currentStep.kind === 'response') && inputRecord.id !== outputRecord.id && witnessAmount > .001;
    inputWitness.userData.entity = inputRecord;
    inputWitness.position.copy(workPosition).add(new THREE.Vector3(-.75 * witnessAmount, .12 * witnessAmount, .22));
    witnessPaper.opacity = witnessFace.opacity = ease(beat.progress, .56, .60);
    if (beat.phase === 'arriving') {
      if (beat.progress < .36) transit.getPointAt(beat.arrival, packetPosition); else seating.getPoint(beat.seating, packetPosition);
    } else if (beat.progress < .74) packetPosition.copy(workPosition); else release.getPoint(beat.release, packetPosition);
    packet.position.copy(packetPosition); packet.rotation.set(0, 0, 0); packet.scale.setScalar(1);
    if (!painted || transformed !== beat.transformed) {
      transformed = beat.transformed; painted = true; faceMaterial.map = labels[Number(transformed)].texture; receiptMaterial.map = receipts[Number(transformed)].texture;
    }
    catalogTab.position.x = currentLens === 0 && !beforeFields.catalog && !!afterFields.catalog ? -.12 + beat.operation * .25 : .13;
    const beforeCount = Math.min(6, Math.max(1, currentIndex)), afterCount = Math.min(6, Math.max(1, currentIndex + 1));
    const inserting = afterCount > beforeCount && beat.operation > 0;
    const retainedTrace = currentLens === 1 && currentStep.kind === 'response';
    if (retainedTrace && variants[1].parent !== collector) collector.add(variants[1]);
    else if (!retainedTrace && variants[1].parent !== packet) packet.add(variants[1]);
    variants[1].visible = currentLens === 1; observedReply.visible = retainedTrace;
    if (retainedTrace) {
      variants[1].position.copy(stations.collector.ports.work).add(new THREE.Vector3(0, 0, .1475));
      collector.visible = true; collector.userData.context = 'completed-trace';
    } else {
      variants[1].position.set(0, 0, -.05 * (6 - beforeCount) + .05 * (afterCount - beforeCount) * beat.operation);
      collector.userData.context = undefined;
    }
    spanReceipts.forEach((receipt, index) => {
      receipt.visible = index >= 6 - (inserting ? afterCount : beforeCount); receipt.position.copy(receiptPositions[index]);
      if (inserting && index === 6 - afterCount) {
        receipt.position.x -= .65 * (1 - ease(beat.operation, .8, 1)); receipt.position.z += .05 * (1 - beat.operation);
      }
    });
    spanLinks.forEach((link, index) => link.visible = index >= 6 - (beat.transformed ? afterCount : beforeCount));
    approvalSeal.visible = beat.transformed ? afterApproval : beforeApproval; approvalCertificate.visible = approvalSeal.visible; auditReceipt.visible = beat.transformed ? afterAudit : beforeAudit;
    membershipToken.visible = currentLens === 3 && currentStep.route.at(-1) === 'gateway';
    membershipToken.position.copy(workPosition).add(new THREE.Vector3(-.58 + beat.operation * .06, .12, .10));
    const scope = beforeScope ? 1 : afterScope ? beat.operation : 0;
    sleeveLeft.position.x = -.295; sleeveRight.position.x = .295; sleeveLatch.position.y = .3475 + (1 - scope) * .11;
    leftPlug.position.x = -(1 - beat.operation) * .12; rightPlug.position.x = (1 - beat.operation) * .12;
    const stamping = currentLens === 2 && !!currentStep.fields.approval && activePort === 'approver';
    const stampStroke = stamping ? ease(beat.progress, .48, .64) * (1 - ease(beat.progress, .64, .74)) : 0;
    stamp.position.set(.20, -.23, .2875 + (1 - stampStroke) * .28);
    handPosition.copy(stamp.position).add(new THREE.Vector3(0, 0, .20)); hand.position.copy(handPosition); armBetween(forearm, elbow, handPosition);
    if (activePort) portPosition.copy(contact(activePort, 'work')); focus.copy(beat.progress >= .36 ? workPosition : packetPosition);
    if (flowTransformAt(currentStep) === .9) focus.lerp(exitPosition, beat.release * .5);
    return { packet: packetPosition, port: activePort ? portPosition : null, portId: activePort, focus, phase: beat.phase, transformed: beat.transformed };
  }
  group.visible = false;
  return { setStep, update, group, dispose: () => { labels.forEach(item => item.texture.dispose()); receipts.forEach(item => item.texture.dispose()); identityFaces.forEach(item => item.label.texture.dispose()); } };
}
