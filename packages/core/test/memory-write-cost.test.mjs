import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyMemoryLog,
  createCortex,
  deserializeMemoryLog,
  forget,
  labelMemory,
  linkMemories,
  remember,
  serializeMemoryLog,
} from '../dist/index.js';

function makeRandom(seed) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return { next, pick: (list) => list[Math.floor(next() * list.length)] };
}

// One random write. Times repeat and step back, so ops arrive out of order.
function randomWrite(random, cortex, ids) {
  const provenance = {
    ts: 100 + Math.floor(random.next() * 12),
    actor: random.pick(['a', 'b']),
  };
  const roll = random.next();
  if (roll < 0.45) {
    return remember(cortex, {
      kind: random.pick(['note', 'fact']),
      text: random.pick(['Kickoff done', 'C++', 'C#', 'Alpha moved', '메모']),
      labels: random.pick([undefined, ['ops'], ['ops.a', 'team']]),
      ...provenance,
    });
  }
  const id = random.pick(ids);
  if (roll < 0.6) return forget(cortex, id, provenance);
  if (roll < 0.8) {
    return labelMemory(cortex, id, random.pick(['x', 'y']), provenance);
  }
  return linkMemories(cortex, id, random.pick(ids), 'about', provenance);
}

test('every write leaves the memories that a replay of the whole log gives', () => {
  const random = makeRandom(7);
  for (let round = 0; round < 25; round += 1) {
    let cortex = createCortex({ actor: 'host', now: () => 100 });
    const ids = ['mem_unknown'];
    const older = [cortex];
    for (let step = 0; step < 25; step += 1) {
      const before = structuredClone(cortex.memories);
      const written = randomWrite(random, cortex, ids);
      assert.deepEqual(cortex.memories, before);
      cortex = written.cortex;
      assert.deepEqual(cortex.memories, applyMemoryLog(cortex.log));
      if (written.memory) ids.push(written.memory.id);
      older.push(cortex);

      // Go on from an older cortex, from a log that lost an op, or after a restart.
      const roll = random.next();
      if (roll < 0.08) cortex = random.pick(older);
      else if (roll < 0.12) cortex.log.ops.shift();
      else if (roll < 0.16) {
        const log = deserializeMemoryLog(serializeMemoryLog(cortex.log));
        cortex = createCortex({ actor: 'host', now: () => 100, log });
      }
    }
  }
});

test('a write to a log with foreign memory ids or times matches a full replay', () => {
  const { op } = remember(createCortex({ actor: 'host', now: () => 5 }), {
    kind: 'note',
    text: 'Imported',
  });
  for (const ops of [
    [{ ...op, memory: { ...op.memory, id: 'note-1' } }],
    [op, { op: 'forget', id: op.memory.id, ts: undefined, actor: 'host' }],
    [op, { op: 'label', id: op.memory.id, labels: ['x'], ts: 6 }],
  ]) {
    let cortex = createCortex({ now: () => 9, log: { version: 1, ops } });
    for (const id of ['note-1', op.memory.id]) {
      cortex = labelMemory(cortex, id, 'ops').cortex;
      assert.deepEqual(cortex.memories, applyMemoryLog(cortex.log));
      cortex = forget(cortex, id, { ts: 7 }).cortex;
      assert.deepEqual(cortex.memories, applyMemoryLog(cortex.log));
    }
  }
});

test('a write costs the same at the start and after many memories', (t) => {
  // Every memory, label and relation that is worked out is normalized once or
  // more, so the calls count the work.
  const { normalize } = String.prototype;
  let calls = 0;
  t.after(() => {
    String.prototype.normalize = normalize;
  });
  String.prototype.normalize = function (...args) {
    calls += 1;
    return normalize.apply(this, args);
  };

  let ts = 0;
  let cortex = createCortex({ actor: 'agent', now: () => (ts += 1) });
  const costs = [];
  for (let turn = 0; turn < 60; turn += 1) {
    calls = 0;
    const written = remember(cortex, {
      kind: 'fact',
      text: `Fact ${turn}`,
      labels: ['chat'],
    });
    cortex = labelMemory(written.cortex, written.memory.id, 'seen').cortex;
    cortex = linkMemories(
      cortex,
      written.memory.id,
      cortex.memories[0].id,
      'follows'
    ).cortex;
    if (turn > 0) {
      cortex = forget(cortex, cortex.memories[0].id).cortex;
    }
    costs.push(calls);
  }
  assert.ok(costs[0] > 0);
  assert.equal(costs[59], costs[1]);
});
