import assert from 'node:assert/strict';
import { exhibitAt, exhibitConcepts, exhibitCycleSeconds, exhibitPhases, stillExhibit, type ExhibitChannels } from '../src/data/exhibit-motion';
import type { LayerId } from '../src/data/aspect-flows';

const layers = Object.keys(exhibitConcepts) as LayerId[];
const channelNames = Object.keys(exhibitAt('edge', 0).channels) as (keyof ExhibitChannels)[];
const epsilon = 1e-5;
let samples = 0;

for (const layer of layers) {
  const rest = exhibitAt(layer, 0);
  const wrap = exhibitAt(layer, exhibitCycleSeconds);
  assert.deepEqual(wrap.channels, rest.channels, `${layer} does not restart at rest`);
  assert(Object.values(rest.channels).every(value => value === 0), `${layer} has a nonzero resting channel`);
  assert.deepEqual(exhibitAt(layer, Number.NaN).channels, rest.channels);
  assert.deepEqual(exhibitAt(layer, -1).channels, rest.channels);
  assert.equal(exhibitPhases[layer].length, 4);
  assert.equal(new Set(exhibitPhases[layer].map(phase => phase.id)).size, 4);
  assert.equal(exhibitPhases[layer][0].from, 0);
  assert.equal(exhibitPhases[layer][3].to, exhibitCycleSeconds);

  for (let step = 0; step <= 9600; step++) {
    const time = step / 1000;
    const pose = exhibitAt(layer, time);
    const channels = pose.channels;
    assert(Number.isFinite(pose.progress) && pose.progress >= 0 && pose.progress < 1);
    assert(Number.isFinite(pose.phaseProgress) && pose.phaseProgress >= 0 && pose.phaseProgress <= 1);
    assert(pose.readout.length > 0 && pose.entity.length > 0);
    for (const channel of channelNames) assert(Number.isFinite(channels[channel]) && channels[channel] >= 0 && channels[channel] <= 1, `${layer}.${channel} is not bounded at ${time}`);
    if (layer === 'edge') {
      if (channels.admission > 0) assert.equal(channels.filter, 1, 'Admission starts before boundary checks finish');
      assert(channels.admission === 0 || channels.reject === 0, 'Admitted and rejected examples overlap causally');
    }
    if (layer === 'cdn') {
      if (channels.cacheCopy > 0) assert.equal(channels.cacheLookup, 1, 'A copy appears before the public variant matches');
      if (channels.cacheReturn > 0) assert.equal(channels.cacheCopy, 1, 'The reply returns before the copy is ready');
      assert.equal(channels.runtimeExecute, 0, 'A cache hit unexpectedly executes origin work');
    }
    if (layer === 'gateway') {
      if (channels.key > 0) assert.equal(channels.identity, 1, 'The key moves before identity is established');
      if (channels.pass > 0) assert.equal(channels.door, 1, 'The actor crosses a door that is not fully open');
      if (time > 7.8 && channels.pass < 1) assert.equal(channels.entity, 0, 'An actor visibly travels backwards while the scene resets');
    }
    if (layer === 'experience' && channels.uxCompose === 1) assert.equal(channels.uxFragments, 0, 'The composed document still has detached fragments');
    if (layer === 'business' && channels.jigsawCommit > 0) {
      assert.equal(channels.jigsawJoin, 1, 'The domain commits before its extension contracts join');
      assert.equal(channels.jigsawDetach, 0, 'The domain commits with a detached extension');
    }
    if (layer === 'runtime' && channels.runtimePersist > 0) assert.equal(channels.runtimeExecute, 1, 'The store persists before execution completes');
    samples++;
  }

  const seams = [0, ...exhibitPhases[layer].map(phase => phase.to)];
  for (const time of seams) {
    const before = exhibitAt(layer, time === 0 ? exhibitCycleSeconds - epsilon : time - epsilon);
    const after = exhibitAt(layer, time + epsilon);
    for (const channel of channelNames) assert(Math.abs(before.channels[channel] - after.channels[channel]) < .0001, `${layer}.${channel} jumps at ${time}`);
  }
  for (const time of [.45, .6, 1.05, 2.1, 2.4, 4.8, 7.2, 7.8, 9.3]) {
    const a = exhibitAt(layer, time - epsilon).channels;
    const b = exhibitAt(layer, time).channels;
    const c = exhibitAt(layer, time + epsilon).channels;
    for (const channel of channelNames) assert(Math.abs((b[channel] - a[channel]) / epsilon - (c[channel] - b[channel]) / epsilon) < .002, `${layer}.${channel} has a velocity discontinuity at ${time}`);
  }

  const still = stillExhibit(layer);
  assert.equal(still.still, true);
  assert.equal(still.phase.operation, 'settle', `${layer} does not have a settled reduced-motion explanation`);
  assert.deepEqual(still, stillExhibit(layer), `${layer} reduced-motion pose changes without input`);
  assert.equal(still.channels.entity, 1, `${layer} reduced-motion example entity is absent`);
}

const count = (kind: 'existing' | 'additions') => layers.reduce((sum, layer) => sum + exhibitConcepts[layer][kind].reduce((subtotal, part) => subtotal + part.count, 0), 0);
assert.equal(count('existing'), 74, 'The concept inventory drifted from the original sculpture count');
assert(count('additions') >= 50 && count('additions') <= 76, 'The planned detail falls outside the Hero scope');
for (const layer of layers) for (const part of [...exhibitConcepts[layer].existing, ...exhibitConcepts[layer].additions]) {
  assert(Number.isInteger(part.count) && part.count > 0);
  assert(part.name.length > 0 && part.purpose.length > 0);
}

console.log(`Exhibit motion passed: ${samples} causal poses, 24 phases, continuous wrap and phase boundaries, deterministic reduced-motion poses; inventory ${count('existing')} existing + ${count('additions')} planned = ${count('existing') + count('additions')} purposeful parts.`);
