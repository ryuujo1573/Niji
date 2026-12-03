import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { aspects } from '../data/architecture';
import { aspectFlows, endpointName, type LayerId } from '../data/aspect-flows';
import { entityFrame } from '../data/entity-model';
import { exhibitAt, exhibitCycleSeconds, exhibitPhases, stillExhibit, type ExhibitPose } from '../data/exhibit-motion';
import { layerEntries } from '../data/sculpture-model';
import { makeSculptures, palettes } from './sculptures';
import { flowBeatAt, flowTransformAt, makeFlowScene } from './flow-scene';

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const symbolsOnly = new URLSearchParams(location.search).get('view') === 'symbols';
const state = { selected: -1, lens: -1, hovered: -1, paused: reduced.matches, theme: 'light' as 'light' | 'dark', selectedAt: 0 };
const flow = { step: 0, startedAt: 0, finished: false };
const flowDuration = 8000;
let clock = 0, lastTime = performance.now(), lastFieldState = '', lastPhase = '', symbolTimer = 0;
let wakeScene = () => {}, resetCamera = () => {};
const hover = $('#hover-caption');
const stepModel = () => aspectFlows[state.lens]?.steps[flow.step];
const progressAt = () => Math.min(1, Math.max(0, (clock - flow.startedAt) / flowDuration));
function updateURL() {
  const params = new URLSearchParams();
  if (state.selected >= 0) params.set('layer', layerEntries[state.selected].id);
  if (state.lens >= 0) params.set('lens', aspects[state.lens].id);
  if (symbolsOnly) params.set('view', 'symbols');
  history.replaceState(null, '', params.size ? `/?${params}` : '/');
}
function updatePause() {
  $('#motion-toggle').setAttribute('aria-label', reduced.matches ? 'Motion reduced by system preference' : state.paused ? 'Resume motion' : 'Pause motion');
  $<HTMLButtonElement>('#motion-toggle').disabled = reduced.matches;
  $('#motion-toggle .pause-icon').hidden = state.paused;
  $('#motion-toggle .play-icon').hidden = !state.paused;
  document.body.toggleAttribute('data-paused', state.paused || reduced.matches);
}
function setTheme(theme: 'light' | 'dark') {
  state.theme = theme; document.documentElement.dataset.theme = theme;
  $('#theme-toggle').setAttribute('aria-label', `Switch to ${theme === 'light' ? 'dark' : 'light'} theme`);
  $('#theme-toggle .light-theme-icon').hidden = theme === 'dark'; $('#theme-toggle .dark-theme-icon').hidden = theme === 'light';
  try { localStorage.setItem('pub-world-theme', theme); } catch {}
  wakeScene();
}
function updateFields(transformed: boolean) {
  const step = stepModel(); if (!step) return;
  const key = `${state.lens}:${flow.step}:${transformed}`; if (key === lastFieldState) return;
  lastFieldState = key;
  const incoming = entityFrame(state.lens, flow.step, false), frame = entityFrame(state.lens, flow.step, transformed);
  const previous = incoming.record.id === frame.record.id ? incoming.fields : {};
  const fields = frame.fields;
  $('#entity-identity').textContent = `${frame.record.type} · ${frame.record.id}`;
  $('#entity-relation').textContent = frame.relation;
  $('#entity-fields').replaceChildren(...Object.entries(fields).map(([name, value]) => {
    const row = document.createElement('div'), label = document.createElement('span'), field = document.createElement('strong');
    label.textContent = name; field.textContent = value;
    if (transformed && previous[name] !== value) row.className = 'field-changed';
    row.append(label, field); return row;
  }));
}
function updateFlow() {
  const model = aspectFlows[state.lens], step = stepModel(); if (!model || !step) return;
  $('#flow-perspective').textContent = aspects[state.lens].name; $('#flow-entity').textContent = model.entity;
  $('#flow-kind').textContent = step.kind === 'control' ? 'CONTROL' : step.kind === 'local' ? 'LOCAL WORK' : step.kind.toUpperCase();
  $('#flow-route').textContent = step.route.map(endpointName).join(' → ');
  $('#flow-counter').textContent = `${String(flow.step + 1).padStart(2, '0')} / ${String(model.steps.length).padStart(2, '0')}`;
  $('#flow-title').textContent = step.title; $('#flow-note').textContent = step.note;
  $('#flow-progress').replaceChildren(...model.steps.map((item, index) => {
    const button = document.createElement('button'); button.setAttribute('aria-label', `Step ${index + 1}: ${item.title}`);
    button.setAttribute('aria-current', index === flow.step ? 'step' : 'false');
    button.className = index === flow.step ? 'is-active' : index < flow.step ? 'is-complete' : '';
    button.addEventListener('click', () => setFlowStep(index, false)); return button;
  }));
  updateFields(flowBeatAt(progressAt(), reduced.matches, flowTransformAt(stepModel())).transformed);
  $('#scene-announcement').textContent = `${aspects[state.lens].name}. Step ${flow.step + 1}: ${step.title}. ${step.note}`;
}
function updateStory() {
  const lens = state.lens >= 0, selected = state.selected >= 0;
  document.body.toggleAttribute('data-focus', selected && !lens); document.body.toggleAttribute('data-lens', lens);
  $('#intro').hidden = selected || lens; $('#focus-story').hidden = !selected || lens; $('#flow-story').hidden = !lens;
  $('#whole-system').hidden = !selected && !lens; hover.hidden = true; $('#part-readout').hidden = true;
  $('#dock-readout').textContent = lens ? aspects[state.lens].name : 'One system. Five perspectives.';
  if (selected && !lens) {
    const entry = layerEntries[state.selected], number = String(state.selected + 1).padStart(2, '0');
    $('#story-number').textContent = number; $('#story-symbol').textContent = entry.symbol;
    $('#story-title').textContent = entry.name; $('#story-summary').textContent = entry.summary;
    $('#position-readout').textContent = `${number} / 06`;
    $('#mechanism-stages').replaceChildren(...exhibitPhases[entry.id].map(phase => { const mark = document.createElement('span'); mark.dataset.phase = phase.id; return mark; }));
    $('#scene-announcement').textContent = `${entry.name}. ${entry.summary}`;
  }
  all('[data-object]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.object) === state.selected)));
  all('[data-fallback]').forEach(button => button.classList.toggle('is-active', Number(button.dataset.fallback) === state.selected));
  all('[data-lens]').forEach(button => { const active = Number(button.dataset.lens) === state.lens; button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active)); });
  if (lens) updateFlow(); updatePause(); updateURL(); lastPhase = ''; wakeScene();
}
function setFlowStep(index: number, play: boolean) {
  const model = aspectFlows[state.lens]; if (!model) return;
  flow.step = (index + model.steps.length) % model.steps.length; flow.startedAt = clock - (play && !reduced.matches ? 0 : flowDuration); flow.finished = false;
  state.selected = -1; state.paused = !play || reduced.matches; lastFieldState = ''; updateStory();
}
function selectObject(index: number) {
  if (state.lens >= 0) {
    const matching = aspectFlows[state.lens].steps.findIndex(step => step.at === layerEntries[index].id);
    if (matching >= 0) { setFlowStep(matching, false); return; }
    state.lens = -1;
  }
  state.selected = index; state.selectedAt = clock; state.paused = reduced.matches; state.hovered = -1; updateStory();
}
function selectLens(index: number) {
  state.lens = index; state.selected = -1; state.hovered = -1; state.paused = reduced.matches;
  flow.step = 0; flow.startedAt = clock - (reduced.matches ? flowDuration : 0); flow.finished = false; lastFieldState = ''; resetCamera(); updateStory();
}
function wholeSystem() {
  state.selected = state.lens = state.hovered = -1; state.paused = reduced.matches; state.selectedAt = clock;
  resetCamera(); updateStory();
}
function toggleMotion() {
  if (reduced.matches) return;
  if (state.lens >= 0 && !state.paused) state.paused = true;
  else if (state.lens >= 0 && progressAt() >= 1) { if (flow.finished) flow.step = 0; flow.startedAt = clock; flow.finished = false; state.paused = false; lastFieldState = ''; updateFlow(); }
  else state.paused = !state.paused;
  updatePause(); wakeScene();
}
function showHover(index: number, x: number, y: number, meaning = '') {
  if (index === state.selected) {
    $('#part-readout').hidden = !meaning; $('#part-readout').textContent = meaning; hover.hidden = true; return;
  }
  if (matchMedia('(pointer: coarse)').matches) return;
  const entry = layerEntries[index];
  $('#hover-number').textContent = String(index + 1).padStart(2, '0'); $('#hover-name').textContent = entry.name; $('#hover-role').textContent = entry.label;
  hover.style.left = `${Math.min(innerWidth - 230, Math.max(16, x + 17))}px`; hover.style.top = `${Math.max(85, Math.min(innerHeight - 155, y - 32))}px`; hover.hidden = false;
}
function advance(dt: number) {
  if (!state.paused && !reduced.matches && !(state.selected < 0 && state.lens < 0 && state.hovered >= 0)) clock += Math.min(dt, 1 / 30) * 1000;
  if (state.lens >= 0 && !state.paused && progressAt() >= 1) {
    if (flow.step === aspectFlows[state.lens].steps.length - 1) { flow.finished = true; state.paused = true; updatePause(); }
    else { flow.step++; flow.startedAt = clock; lastFieldState = ''; updateFlow(); }
  }
  if (state.lens >= 0) {
    const beat = flowBeatAt(progressAt(), reduced.matches, flowTransformAt(stepModel())); updateFields(beat.transformed);
    const target = stepModel()!.route.at(-1)!;
    $('#flow-beat').textContent = beat.phase === 'arriving' ? `Arriving · ${endpointName(target)}` : beat.phase === 'working' ? beat.transformed ? 'Result ready' : 'Working at the boundary' : 'Result held · ready to continue';
  } else if (state.selected >= 0) {
    const id = layerEntries[state.selected].id;
    const pose = reduced.matches ? stillExhibit(id) : exhibitAt(id, (clock - state.selectedAt) / 1000);
    if (lastPhase !== pose.phase.id) {
      lastPhase = pose.phase.id; $('#mechanism-phase').textContent = pose.phase.title;
      all('#mechanism-stages span').forEach(mark => mark.classList.toggle('is-active', mark.dataset.phase === pose.phase.id));
    }
    $('#mechanism-fact').textContent = pose.readout;
  }
}
all('[data-object]').forEach(button => {
  const index = Number(button.dataset.object); button.addEventListener('click', () => selectObject(index));
  button.addEventListener('focus', () => { state.hovered = index; const bounds = button.getBoundingClientRect(); showHover(index, bounds.right, bounds.top); wakeScene(); });
  button.addEventListener('blur', () => { state.hovered = -1; hover.hidden = true; wakeScene(); });
});
all('[data-fallback]').forEach(button => button.addEventListener('click', () => selectObject(Number(button.dataset.fallback))));
all('[data-lens]').forEach(button => button.addEventListener('click', () => selectLens(Number(button.dataset.lens))));
$('#whole-system').addEventListener('click', wholeSystem); $('#motion-toggle').addEventListener('click', toggleMotion);
$('#theme-toggle').addEventListener('click', () => setTheme(state.theme === 'light' ? 'dark' : 'light'));
$('#previous-object').addEventListener('click', () => selectObject((state.selected + 5) % 6)); $('#next-object').addEventListener('click', () => selectObject((state.selected + 1) % 6));
$('#flow-previous').addEventListener('click', () => setFlowStep(flow.step - 1, false)); $('#flow-next').addEventListener('click', () => setFlowStep(flow.step + 1, false));
document.addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (/^[1-6]$/.test(event.key)) { event.preventDefault(); selectObject(Number(event.key) - 1); }
  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    event.preventDefault(); const direction = event.key === 'ArrowRight' ? 1 : -1;
    if (state.lens >= 0) setFlowStep(flow.step + direction, false); else selectObject((Math.max(0, state.selected) + direction + 6) % 6);
  }
  if (event.code === 'Space' && !(event.target as Element).closest('button,a')) { event.preventDefault(); toggleMotion(); }
  if (event.key === 'Escape') wholeSystem();
});
reduced.addEventListener('change', () => {
  if (reduced.matches) { state.paused = true; if (state.lens >= 0) flow.startedAt = clock - flowDuration; }
  lastFieldState = ''; updateStory();
});

function aspectPose(id: LayerId, p: number): ExhibitPose {
  const pose = exhibitAt(id, 0); pose.channels.uxCompose = 1; pose.channels.jigsawJoin = 1;
  const operation = THREE.MathUtils.smoothstep(p, .46, .64);
  if (id === 'edge') { pose.channels.filter = operation; pose.channels.admission = THREE.MathUtils.smoothstep(p, .64, .78); }
  if (id === 'gateway') { pose.channels.identity = operation; pose.channels.key = operation; pose.channels.door = THREE.MathUtils.smoothstep(p, .64, .82); }
  if (id === 'experience') { pose.channels.uxCompose = operation; pose.channels.uxFragments = (1 - operation) * .6; }
  if (id === 'runtime') { pose.channels.runtimeExecute = operation; pose.channels.runtimePersist = stepModel()?.effect === 'commit' ? THREE.MathUtils.smoothstep(p, .74, .9) : 0; }
  return pose;
}
function mountWorld() {
  const container = $('#world-canvas');
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true }); renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12; renderer.setClearColor(0x000000, 0);
  renderer.domElement.setAttribute('aria-hidden', 'true'); container.append(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-8, 8, 5.4, -5.4, .1, 100);
  camera.position.set(8, 7, 13);
  const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.dampingFactor = .08; controls.enablePan = false;
  controls.minZoom = .4; controls.maxZoom = 10; controls.minPolarAngle = .72; controls.maxPolarAngle = 1.48; controls.update();
  const ambient = new THREE.HemisphereLight(0xffffff, 0x7c8a74, 2.1); scene.add(ambient);
  const key = new THREE.DirectionalLight(0xfff6df, 2.7); key.position.set(-5, 10, 8); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = -10; key.shadow.camera.right = 10; key.shadow.camera.top = 10; key.shadow.camera.bottom = -10;
  key.shadow.normalBias = .035; key.shadow.bias = -.00015; key.shadow.radius = 5; scene.add(key);
  const fill = new THREE.DirectionalLight(0xdde8d2, 1); fill.position.set(6, 1, -5); scene.add(fill);
  const root = new THREE.Group(); scene.add(root);
  const sculpture = makeSculptures(root), dataScene = makeFlowScene(root, sculpture.items);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ opacity: .07 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2(), projected = new THREE.Vector3(), focus = new THREE.Vector3();
  const hotspots = all('[data-object]'), opacities = sculpture.items.map(() => 1), color = new THREE.Color(), activeColor = new THREE.Color();
  let frame = 0, running = false, inView = true, disposed = false, dragging = false, manualZoom = 1, zoomTarget = 1, currentTheme = '';
  let down: { x: number; y: number } | null = null;
  function resize() {
    const width = container.clientWidth, height = container.clientHeight, portrait = width <= 720, frustum = portrait ? 14.5 : 10.8, ratio = width / height;
    camera.left = -frustum * ratio / 2; camera.right = frustum * ratio / 2; camera.top = frustum / 2; camera.bottom = -frustum / 2;
    if (portrait && ratio < .52) { camera.left = -3.4; camera.right = 3.4; camera.top = 3.4 / ratio; camera.bottom = -3.4 / ratio; }
    camera.updateProjectionMatrix(); renderer.setSize(width, height); wake();
  }
  const observer = new ResizeObserver(resize); observer.observe(container);
  function fitFocus(point: THREE.Vector3, zoom: number, screenX: number, screenY: number) {
    const m = camera.matrixWorld.elements, rx = m[0], ry = m[1], rz = m[2], ux = m[4], uy = m[5], uz = m[6];
    const x = (screenX * 2 - 1) * camera.right / zoom - rx * point.x - ry * point.y - rz * point.z;
    const y = (1 - screenY * 2) * camera.top / zoom - ux * point.x - uy * point.y - uz * point.z;
    const determinant = rx * uy - ry * ux;
    return { x: (x * uy - ry * y) / determinant, y: (rx * y - x * ux) / determinant };
  }
  function animate(now: number) {
    frame = 0; if (disposed || !inView || document.hidden) { running = false; return; }
    const dt = Math.min((now - lastTime) / 1000, 1 / 30); lastTime = now; advance(dt);
    const ease = reduced.matches ? 1 : 1 - Math.exp(-dt * 5.2), portrait = container.clientWidth <= 720;
    const flowing = state.lens >= 0, step = stepModel(), p = progressAt();
    const destination = step?.route.at(-1);
    const targetLayer = flowing ? layerEntries.findIndex(layer => layer.id === (layerEntries.some(entry => entry.id === destination) ? destination : step?.at)) : state.selected;
    const focused = targetLayer >= 0;
    const tour = !focused && !reduced.matches ? Math.floor(Math.max(0, clock - 1400) / (exhibitCycleSeconds * 1000)) % 6 : -1;
    if (currentTheme !== state.theme) {
      currentTheme = state.theme; sculpture.setTheme(state.theme); activeColor.set(palettes[state.theme].accent);
      ambient.intensity = state.theme === 'dark' ? 1.9 : 2.1; key.intensity = state.theme === 'dark' ? 2.15 : 2.7;
      (floor.material as THREE.ShadowMaterial).opacity = state.theme === 'dark' ? .15 : .07;
    }
    let moving = !state.paused && !reduced.matches;
    sculpture.items.forEach((item, i) => {
      const externalWork = flowing && !layerEntries.some(layer => layer.id === step!.route.at(-1));
      const active = i === targetLayer && !(portrait && externalWork && p >= .36), hovered = i === state.hovered;
      const participating = flowing && step!.route.includes(item.id);
      const opacityTarget = focused && !active ? (flowing && participating && p < .46 ? .12 : 0) : 1;
      opacities[i] += (opacityTarget - opacities[i]) * ease; item.group.visible = opacities[i] > .004; if (Math.abs(opacities[i] - opacityTarget) > .001) moving = true;
      item.meshes.forEach(mesh => {
        const material = mesh.material as THREE.MeshStandardMaterial; material.opacity = opacities[i]; material.depthWrite = opacities[i] > .9;
        mesh.castShadow = i === 5 && opacities[i] > .95;
        color.copy(material.userData.baseColor); if (hovered && material.userData.tone === 'shade') color.lerp(activeColor, .15);
        material.color.lerp(color, ease);
      });
      const localTime = state.selected >= 0 ? (clock - state.selectedAt) / 1000 : Math.max(0, clock - 1400) / 1000;
      let pose = exhibitAt(item.id, 0);
      if (flowing) pose = active ? aspectPose(item.id, reduced.matches ? 1 : p) : exhibitAt(item.id, 0);
      else if (i === state.selected) pose = reduced.matches ? stillExhibit(item.id) : exhibitAt(item.id, localTime);
      else if (i === tour && clock >= 1400) pose = exhibitAt(item.id, localTime);
      item.action(pose.progress, clock / 1000, pose);
    });
    dataScene.setStep(state.lens, step, state.theme, flow.step);
    const flowView = flowing ? dataScene.update(p, reduced.matches) : null;
    if (flowing) dataScene.group.children.forEach(child => {
      const endpoint = child.userData.endpoint;
      if (endpoint) child.visible = (step!.route.includes(endpoint) || child.userData.context === 'completed-trace') && (!portrait || p < .36 || endpoint === step!.route.at(-1));
    });
    if (flowView && step) {
      const work = sculpture.items[targetLayer].ports.work.clone().add(sculpture.items[targetLayer].group.position);
      focus.copy(flowView.focus).lerp(work, flowView.port ? (portrait ? .1 : .35) : .2);
      if (portrait && targetLayer === 5 && !flowView.port && p >= .36) focus.lerp(sculpture.items[targetLayer].anchor.clone().add(sculpture.items[targetLayer].group.position), .8);
    } else if (focused) focus.copy(sculpture.items[targetLayer].anchor).add(sculpture.items[targetLayer].group.position);
    else focus.set(0, .2, 0);
    zoomTarget = (focused ? flowing ? portrait && targetLayer === 5 && !flowView?.port ? 1.55 : 1.95 : (portrait ? 2.05 : 2.45) : 1) * manualZoom;
    let screenY = focused ? .43 : .49;
    if (portrait) {
      const captionTop = focused ? $(flowing ? '#flow-story' : '#focus-story').getBoundingClientRect().top : 0;
      screenY = focused ? (80 + Math.max(180, captionTop - 25)) / (2 * container.clientHeight) : .61;
    }
    const placement = fitFocus(focus, zoomTarget, portrait ? .5 : focused ? .66 : .62, screenY);
    const oldX = root.position.x, oldY = root.position.y, oldZoom = camera.zoom;
    root.position.x += (placement.x - root.position.x) * ease; root.position.y += (placement.y - root.position.y) * ease; camera.zoom += (zoomTarget - camera.zoom) * ease;
    if (Math.abs(root.position.x - oldX) + Math.abs(root.position.y - oldY) + Math.abs(camera.zoom - oldZoom) > .00005) moving = true;
    floor.position.y = root.position.y - 4.02; floor.visible = !focused || targetLayer === 5;
    camera.updateProjectionMatrix(); root.updateMatrixWorld(true);
    sculpture.items.forEach((item, i) => {
      projected.copy(item.anchor); item.group.localToWorld(projected); projected.project(camera);
      hotspots[i].style.left = `${(projected.x * .5 + .5) * container.clientWidth}px`; hotspots[i].style.top = `${(-projected.y * .5 + .5) * container.clientHeight}px`;
      hotspots[i].style.visibility = Math.abs(projected.x) > .95 || Math.abs(projected.y) > .92 ? 'hidden' : 'visible';
    });
    $('#proxy-caption').hidden = focused || portrait;
    if (!focused && !portrait) {
      projected.set(-1.9, 1.87, 0); root.localToWorld(projected); projected.project(camera);
      $('#proxy-caption').style.left = `${(projected.x * .5 + .5) * container.clientWidth}px`; $('#proxy-caption').style.top = `${(-projected.y * .5 + .5) * container.clientHeight}px`;
    }
    if (controls.update(dt)) moving = true;
    renderer.render(scene, camera);
    if (moving || dragging) frame = requestAnimationFrame(animate); else running = false;
  }
  function wake() {
    if (running || disposed || !inView || document.hidden) return;
    running = true; lastTime = performance.now(); frame = requestAnimationFrame(animate);
  }
  wakeScene = wake;
  resetCamera = () => { camera.position.set(8, 7, 13); controls.target.set(0, 0, 0); manualZoom = 1; controls.update(); wake(); };
  function hitAt(x: number, y: number) {
    const bounds = renderer.domElement.getBoundingClientRect(); pointer.set((x - bounds.left) / bounds.width * 2 - 1, -(y - bounds.top) / bounds.height * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    return raycaster.intersectObjects(sculpture.targets, false).find(hit => {
      const index = hit.object.userData.layer; return opacities[index] > .1 && hit.object.visible;
    })?.object;
  }
  renderer.domElement.addEventListener('pointerdown', event => { down = { x: event.clientX, y: event.clientY }; $('#world').focus({ preventScroll: true }); hover.hidden = true; });
  renderer.domElement.addEventListener('pointermove', event => {
    if (down) return;
    const hit = hitAt(event.clientX, event.clientY), index = hit?.userData.layer as number | undefined, old = state.hovered;
    state.hovered = index ?? -1; renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
    if (index === undefined) { hover.hidden = true; $('#part-readout').hidden = true; }
    else showHover(index, event.clientX, event.clientY, hit?.userData.meaning);
    if (old !== state.hovered) wake();
  });
  renderer.domElement.addEventListener('pointerup', event => {
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 6) { const hit = hitAt(event.clientX, event.clientY); if (hit) selectObject(hit.userData.layer); }
    down = null;
  });
  renderer.domElement.addEventListener('pointercancel', () => down = null);
  renderer.domElement.addEventListener('pointerleave', () => { state.hovered = -1; hover.hidden = true; $('#part-readout').hidden = true; down = null; wake(); });
  controls.addEventListener('start', () => { dragging = true; wake(); }); controls.addEventListener('change', wake);
  controls.addEventListener('end', () => { dragging = false; manualZoom *= camera.zoom / zoomTarget; wake(); });
  const visibility = new IntersectionObserver(entries => {
    inView = entries[entries.length - 1].isIntersecting;
    if (inView) wake(); else { cancelAnimationFrame(frame); running = false; }
  }, { rootMargin: '120px 0px' }); visibility.observe(container);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(frame); running = false; } else wake(); });
  renderer.domElement.addEventListener('webglcontextlost', event => { event.preventDefault(); cancelAnimationFrame(frame); running = false; showFallback(); });
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    disposed = true; cancelAnimationFrame(frame); observer.disconnect(); visibility.disconnect(); controls.dispose();
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    scene.traverse(object => { if (object instanceof THREE.Mesh || object instanceof THREE.Line) { geometries.add(object.geometry); (Array.isArray(object.material) ? object.material : [object.material]).forEach(material => materials.add(material)); } });
    geometries.forEach(geometry => geometry.dispose()); materials.forEach(material => material.dispose()); sculpture.dispose(); dataScene.dispose(); renderer.dispose();
  }, { once: true });
  resize(); wake();
}
function showFallback() {
  document.body.classList.add('no-webgl'); $('#fallback-world').hidden = false; $('#object-access').hidden = true; $('#proxy-caption').hidden = true;
  $('#gesture-hint').textContent = 'Select a symbol · follow the same operation';
  clearInterval(symbolTimer); lastTime = performance.now();
  symbolTimer = window.setInterval(() => { const now = performance.now(); if (!document.hidden) advance((now - lastTime) / 1000); lastTime = now; }, 33);
  wakeScene = () => advance(0);
}
try { const saved = localStorage.getItem('pub-world-theme'); if (saved === 'dark' || saved === 'light') state.theme = saved; } catch {}
const params = new URLSearchParams(location.search); state.selected = layerEntries.findIndex(entry => entry.id === params.get('layer')); state.lens = aspects.findIndex(aspect => aspect.id === params.get('lens'));
if (reduced.matches) flow.startedAt = -flowDuration;
if (symbolsOnly) showFallback(); else try { mountWorld(); } catch { showFallback(); }
setTheme(state.theme); updateStory();
