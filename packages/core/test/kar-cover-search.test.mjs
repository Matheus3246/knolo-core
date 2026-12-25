import test from 'node:test';
import assert from 'node:assert/strict';
import { asciiTokens, selectCover } from '../dist/experimental/kar/cover.js';

const FRONTIERS = ['F_S', 'F_O', 'F_Q', 'F_T', 'F_A'];

function randomFrom(seed) {
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  next.below = (count) => Math.floor(next() * count);
  next.pick = (list) => list[next.below(list.length)];
  return next;
}

function* combinations(count, size, start = 0) {
  if (size === 0) return void (yield []);
  for (let index = start; index <= count - size; index += 1)
    for (const rest of combinations(count, size - 1, index + 1))
      yield [index, ...rest];
}

/** Visits every combination. Returns the chosen ids and the visit that decides. */
function enumerate(plan, admissions, texts) {
  const nonempty = plan.coverageMode === 'nonempty';
  const slots = FRONTIERS.map((frontier) =>
    nonempty ? [frontier] : plan.requirements[frontier]
  );
  const byId = new Map();
  for (const { evidenceId, frontier, applicable, requirements } of admissions) {
    if (!applicable) continue;
    const held = byId.get(evidenceId) ?? new Set();
    byId.set(evidenceId, held);
    for (const name of nonempty ? [frontier] : requirements)
      if (slots[FRONTIERS.indexOf(frontier)].includes(name))
        held.add(`${frontier} ${name}`);
  }
  let pool = [...byId].filter(([, held]) => held.size > 0).sort();
  pool.sort(([left], [right]) => (left < right ? -1 : 1));
  if (plan.profile === 'minimum-cover') {
    const seen = new Set();
    pool = pool.filter(([, held]) => {
      const key = [...held].sort().join('|');
      return !seen.has(key) && seen.add(key);
    });
  }
  const similarity = (left, right) => {
    const [a, b] = [left, right].map(
      (id) => new Set(asciiTokens(texts.get(id)))
    );
    const union = new Set([...a, ...b]).size;
    return union === 0
      ? 1
      : [...a].filter((token) => b.has(token)).length / union;
  };
  const redundancy = (ids) => {
    let sum = 0;
    for (const [left, right] of combinations(ids.length, 2))
      sum += similarity(ids[left], ids[right]);
    return Math.round(sum * 1e9);
  };
  let visits = 0;
  let best = null;
  for (
    let size = 0;
    size <= Math.min(plan.cardinalityBound, pool.length);
    size += 1
  ) {
    const found = [];
    for (const combo of combinations(pool.length, size)) {
      visits += 1;
      const counts = FRONTIERS.map(
        (frontier, at) =>
          slots[at].filter((name) =>
            combo.some((index) => pool[index][1].has(`${frontier} ${name}`))
          ).length
      );
      if (
        counts.every(
          (count, at) =>
            count >= Number(plan.floors[FRONTIERS[at]]) * slots[at].length
        )
      )
        found.push({ ids: combo.map((index) => pool[index][0]), counts });
      if (found.length > 0 && plan.profile === 'minimum-cover')
        return { ids: found[0].ids, visits };
    }
    if (plan.profile === 'minimum-cover-redundancy-v1' && found.length > 0) {
      found.sort((left, right) => redundancy(left.ids) - redundancy(right.ids));
      return { ids: found[0].ids, visits };
    }
    for (const item of found) {
      const order = [1, 0, 2, 3, 4].map(
        (at) => item.counts[at] - (best?.counts[at] ?? -1)
      );
      if ((order.find((difference) => difference !== 0) ?? 0) > 0) best = item;
    }
  }
  return { ids: best?.ids ?? null, visits };
}

function randomCase(random) {
  const requirements = {};
  const floors = {};
  for (const frontier of FRONTIERS) {
    const count = random() < 0.5 ? random.below(7) : 0;
    requirements[frontier] = Array.from({ length: count }, (_, at) => `r${at}`);
    floors[frontier] = random.pick(['1', '1', '1', '0', '0.5', '0.25']);
  }
  const plan = {
    coverageMode: random() < 0.15 ? 'nonempty' : 'requirements',
    requirements,
    floors,
    profile: random.pick([
      'minimum-cover',
      'minimum-cover',
      'minimum-cover-redundancy-v1',
      'exp1-lexicographic',
    ]),
    cardinalityBound: random.below(7),
    bounds: { maxCoverVisits: Number.MAX_SAFE_INTEGER },
  };
  const density = random();
  const texts = new Map();
  const admissions = [];
  for (let count = random.below(11); count > 0; count -= 1) {
    const evidenceId = `e${random.below(40)}`;
    texts.set(evidenceId, random.pick(['a b c', 'a b', 'c d e f', 'x', '']));
    for (const frontier of FRONTIERS) {
      const carried = requirements[frontier].filter(() => random() < density);
      if (carried.length > 0 || random() < 0.2)
        admissions.push({
          evidenceId,
          frontier,
          applicable: random() < 0.95,
          requirements: carried,
        });
    }
  }
  return { plan, admissions, texts };
}

test('the search gives the result of a walk over every combination', () => {
  const random = randomFrom(294);
  const statuses = {};
  for (let run = 0; run < 600; run += 1) {
    const { plan, admissions, texts } = randomCase(random);
    const expected = enumerate(plan, admissions, texts);
    const withLimit = (maxCoverVisits) =>
      selectCover({ ...plan, bounds: { maxCoverVisits } }, admissions, texts);
    const label = JSON.stringify({ run, plan, admissions });

    for (const limit of [expected.visits, Number.MAX_SAFE_INTEGER]) {
      const actual = withLimit(limit);
      assert.equal(
        actual.status,
        expected.ids ? 'SATISFIED' : 'UNSATISFIED_EVIDENCE_REQUIREMENTS',
        label
      );
      assert.deepEqual(actual.evidenceIds, expected.ids?.sort() ?? [], label);
      statuses[actual.status] = (statuses[actual.status] ?? 0) + 1;
    }
    // One visit less and the search has to stop, also where it skips a branch.
    for (const limit of [expected.visits - 1, random.below(expected.visits)]) {
      const stopped = withLimit(limit);
      assert.equal(stopped.status, 'SEARCH_BOUND_EXCEEDED', label);
      assert.deepEqual(stopped.evidenceIds, [], label);
    }
  }
  assert.ok(statuses.SATISFIED > 200, JSON.stringify(statuses));
  assert.ok(
    statuses.UNSATISFIED_EVIDENCE_REQUIREMENTS > 200,
    JSON.stringify(statuses)
  );
});

// 40 controls that each meet 3 of 24 duties. The search space up to size 10
// holds 1.2 billion combinations.
function controls() {
  const duties = Array.from({ length: 24 }, (_, at) => `duty-${at}`);
  const random = randomFrom(7);
  const texts = new Map();
  const admissions = Array.from({ length: 40 }, (_, at) => {
    const evidenceId = `control-${String(at).padStart(2, '0')}`;
    texts.set(evidenceId, evidenceId);
    const met = new Set([duties[at % duties.length]]);
    while (met.size < 3) met.add(random.pick(duties));
    return {
      evidenceId,
      frontier: 'F_S',
      applicable: true,
      requirements: [...met],
    };
  });
  const none = [];
  const plan = {
    coverageMode: 'requirements',
    requirements: { F_S: duties, F_O: none, F_Q: none, F_T: none, F_A: none },
    floors: { F_S: '1', F_O: '1', F_Q: '1', F_T: '1', F_A: '1' },
    profile: 'minimum-cover',
    cardinalityBound: 10,
    bounds: { maxCoverVisits: Number.MAX_SAFE_INTEGER },
  };
  return { plan, admissions, texts, duties };
}

test('forty controls and 24 duties are decided without a walk over a billion sets', () => {
  const { plan, admissions, texts, duties } = controls();
  const started = performance.now();
  const cover = selectCover(plan, admissions, texts);
  assert.ok(performance.now() - started < 10_000);
  assert.equal(cover.status, 'SATISFIED');
  const met = new Set(
    admissions
      .filter(({ evidenceId }) => cover.evidenceIds.includes(evidenceId))
      .flatMap(({ requirements }) => requirements)
  );
  assert.equal(met.size, duties.length);

  assert.equal(cover.evidenceIds.length, 9);

  // One less than the minimum is proven impossible, and a small limit still stops the search.
  const smaller = { ...plan, cardinalityBound: cover.evidenceIds.length - 1 };
  assert.equal(
    selectCover(smaller, admissions, texts).status,
    'UNSATISFIED_EVIDENCE_REQUIREMENTS'
  );
  const limited = { ...plan, bounds: { maxCoverVisits: 10_000 } };
  assert.equal(
    selectCover(limited, admissions, texts).status,
    'SEARCH_BOUND_EXCEEDED'
  );
});
