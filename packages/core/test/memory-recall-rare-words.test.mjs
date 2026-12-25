import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyMemoryLog,
  createCortex,
  recall,
  remember,
} from '../dist/index.js';

function memoriesFrom(texts) {
  let ts = 0;
  let cortex = createCortex({ actor: 'host', now: () => (ts += 1) });
  for (const text of texts) {
    const input = typeof text === 'string' ? { text } : text;
    ({ cortex } = remember(cortex, { kind: 'message', ...input }));
  }
  return applyMemoryLog(cortex.log);
}

const chat = memoriesFrom([
  'Caroline: I went to a pottery class yesterday',
  'Melanie: When did you start to paint?',
  'Caroline: It was the best day of the year',
  'Melanie: What did the kids do at the beach?',
  'Caroline: They did go to the park with the dog',
  'Melanie: Did the adoption agency call you back?',
  'Caroline: What did you say to the kids?',
]);

test('recall ranks the memory with the rare query word first', () => {
  const [first] = recall(chat, 'When did Caroline go to the pottery class?');
  assert.equal(first.text, 'Caroline: I went to a pottery class yesterday');

  // "adoption" is in one memory, the other words are in most of them.
  const [agency] = recall(chat, 'Did the adoption people get back to you?');
  assert.equal(agency.text, 'Melanie: Did the adoption agency call you back?');
});

test('recall scores stay between 0 and 1, and one word scores as before', () => {
  const [full] = recall(chat, 'pottery class yesterday');
  assert.equal(full.lexicalScore, 1);
  assert.equal(full.score, 0.45);
  const hits = recall(chat, 'did the unicorn call');
  assert.ok(hits.length > 1);
  for (const hit of hits) {
    assert.ok(hit.lexicalScore > 0 && hit.lexicalScore < 1);
  }

  // All hits for one word tie, so the newest comes first.
  const kids = recall(chat, 'kids');
  assert.deepEqual(
    kids.map(({ ts, lexicalScore }) => [ts, lexicalScore]),
    [
      [7, 1],
      [4, 1],
    ]
  );
});

test('recall counts words among the memories that pass the filters', () => {
  const memories = memoriesFrom([
    { text: 'alpha budget', namespace: 'one' },
    { text: 'alpha review', namespace: 'one' },
    { text: 'alpha plan', namespace: 'one' },
    { text: 'budget', namespace: 'two' },
    { text: 'budget', namespace: 'three' },
    { text: 'budget', namespace: 'four' },
    { text: 'budget', namespace: 'five' },
  ]);
  // Over all memories "budget" is the common word, in this project "alpha" is.
  const hits = recall(memories, 'alpha budget review plan', {
    namespace: 'one',
  });
  const weights = hits.map((hit) => hit.lexicalScore);
  assert.equal(hits.length, 3);
  assert.equal(new Set(weights).size, 1);
});
