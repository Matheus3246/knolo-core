import assert from 'node:assert/strict';
import test from 'node:test';
import { createKnowledgeImageV5 } from '../dist/index.js';
import {
  createKiteSession,
  evaluateKite,
  evaluateKiteSession,
  verifyKiteCertificate,
} from '../dist/kite/index.js';

const WORDS = (
  'approval audit backup billing contract customer deletion delivery device ' +
  'encryption invoice license notice password policy privacy refund renewal ' +
  'retention security storage support travel vendor warranty'
).split(' ');

function randomSource(seed) {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >>> 8) % below;
  };
}

function imageOf(texts) {
  return createKnowledgeImageV5({
    actor: 'kite-mount-test',
    sequence: 1,
    objects: texts.map((text, index) => ({
      kind: 'chunk',
      bytes: new TextEncoder().encode(text),
      meta: { source: `doc-${index}.md` },
    })),
  });
}

function randomTexts(random, count) {
  return Array.from({ length: count }, (_, index) => {
    const words = Array.from(
      { length: 3 + random(6) },
      () => WORDS[random(WORDS.length)]
    );
    // Mixed case and line breaks: the search ignores both.
    return `Section ${index}\n${words.join(random(2) ? '  ' : '\n').toUpperCase()}s.`;
  });
}

function contractOf(terms) {
  return {
    format: 'knolo-kite-contract-1',
    question: 'What does the handbook require?',
    obligations: terms.map((term, index) => ({
      id: `need-${index}`,
      kind: 'evidence',
      term,
    })),
  };
}

const RULES = {
  format: 'knolo-kite-rules-1',
  proposition: 'the handbook covers this',
  support: ['need-0'],
  oppose: [],
  require: [],
  conflicts: [],
  completeness: [],
};

async function countDecodes(run) {
  const { decode } = TextDecoder.prototype;
  let calls = 0;
  TextDecoder.prototype.decode = function (...args) {
    calls += 1;
    return Reflect.apply(decode, this, args);
  };
  try {
    return { value: await run(), calls };
  } finally {
    TextDecoder.prototype.decode = decode;
  }
}

test('more obligations do not read the image again', async () => {
  const image = imageOf(randomTexts(randomSource(1), 40));
  // A mount decodes every string of the image, so the calls count the mounts.
  const mount = await countDecodes(() =>
    createKiteSession({
      image: image.bytes,
      contract: contractOf(['refund']),
      rules: RULES,
    })
  );
  assert.ok(mount.calls > 40);

  for (const count of [1, 25]) {
    const input = {
      image: image.bytes,
      contract: contractOf(WORDS.slice(0, count)),
      rules: RULES,
    };
    const session = createKiteSession(input);
    const first = await countDecodes(() => evaluateKiteSession(session));
    assert.ok(
      first.calls < mount.calls,
      `${count} obligations: ${first.calls} decodes, a mount is ${mount.calls}`
    );
    const again = await countDecodes(() =>
      evaluateKiteSession(session, { asOf: '2026-11-10' })
    );
    assert.ok(again.calls <= first.calls);
    assert.deepEqual(again.value.met, first.value.met);

    const verified = await countDecodes(() =>
      verifyKiteCertificate({
        ...input,
        certificate: first.value.certificate,
      })
    );
    assert.equal(verified.value.ok, true);
    assert.ok(verified.calls < 2 * mount.calls);

    const phaseOne = await countDecodes(() =>
      evaluateKite({ image: input.image, contract: input.contract })
    );
    assert.ok(phaseOne.calls < 2 * mount.calls);
    assert.deepEqual(phaseOne.value.met, first.value.met);
  }
});

test('hits match a plain search of every chunk', async () => {
  const random = randomSource(7);
  for (let round = 0; round < 40; round += 1) {
    const texts = randomTexts(random, 5 + random(60));
    const image = imageOf(texts);
    const terms = Array.from({ length: 1 + random(12) }, () =>
      Array.from(
        { length: 1 + random(2) },
        () => WORDS[random(WORDS.length)]
      ).join(' ')
    );
    const result = await evaluateKiteSession(
      createKiteSession({
        image: image.bytes,
        contract: contractOf(terms),
        rules: RULES,
      })
    );
    const actual = new Map(
      [...result.met, ...result.unmet].map((row) => [row.id, row.hitIds])
    );
    terms.forEach((term, index) => {
      const expected = image.objects
        .filter((object) => {
          const text = Buffer.from(object.bytes).toString('utf8').toLowerCase();
          return term.split(' ').every((word) => text.includes(word));
        })
        .map((object) => object.id)
        .sort()
        .slice(0, 20);
      assert.deepEqual(actual.get(`need-${index}`), expected, term);
    });
  }
});

test('a session follows its current image bytes', async () => {
  const image = imageOf(['Refund within thirty days.', 'Travel policy.']);
  const other = imageOf(['Refund within ten days.', 'Refund form.']);
  const options = { contract: contractOf(['refund']), rules: RULES };
  const session = createKiteSession({ image: image.bytes, ...options });
  const first = await evaluateKiteSession(session);
  assert.equal(first.stateRoot, image.stateRoot);

  // The array that the session was created with, changed in place.
  session.image[session.image.length - 1] ^= 1;
  await assert.rejects(() => evaluateKiteSession(session), {
    code: 'KITE_IMAGE_INVALID',
  });
  session.image[session.image.length - 1] ^= 1;
  assert.deepEqual(await evaluateKiteSession(session), first);

  session.image = other.bytes;
  const changed = await evaluateKiteSession(session);
  assert.equal(changed.stateRoot, other.stateRoot);
  assert.equal(changed.met[0].hitIds.length, 2);

  session.image = image.bytes.slice();
  assert.deepEqual(await evaluateKiteSession(session), first);

  session.image[session.image.length - 1] ^= 1;
  await assert.rejects(() => evaluateKiteSession(session), {
    code: 'KITE_IMAGE_INVALID',
  });
  session.image[session.image.length - 1] ^= 1;

  // A stored session has no mount yet.
  const restored = structuredClone(session);
  assert.deepEqual(await evaluateKiteSession(restored), first);
});

test('changing a result does not change the next one', async () => {
  const image = imageOf(['Refund within thirty days.', 'Travel policy.']);
  const session = createKiteSession({
    image: image.bytes,
    contract: contractOf(['refund', 'warranty']),
    rules: RULES,
  });
  const first = await evaluateKiteSession(session);
  const expected = structuredClone(first);
  first.met[0].hitIds.length = 0;
  first.dependencies.sourcePartitions.push('changed.md');
  first.retrievals.length = 0;
  assert.deepEqual(await evaluateKiteSession(session), expected);
});
