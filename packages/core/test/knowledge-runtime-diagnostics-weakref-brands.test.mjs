import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createKnowledgeImageV5,
  inspectKnowledgeRuntimeV5,
} from '../dist/index.js';

function stripProto(value) {
  return Object.setPrototypeOf(value, null);
}

test('inspectKnowledgeRuntimeV5 rejects prototype-stripped WeakRef and FinalizationRegistry inputs', () => {
  const image = createKnowledgeImageV5({
    actor: 'test',
    sequence: 1,
    objects: [
      { kind: 'chunk', bytes: new TextEncoder().encode('alpha'), meta: {} },
    ],
  });
  const ok = inspectKnowledgeRuntimeV5({ image: image.bytes });
  assert.equal(ok.valid, true);

  for (const exotic of [
    stripProto(new WeakRef({})),
    stripProto(new FinalizationRegistry(() => {})),
  ]) {
    Object.assign(exotic, { image: image.bytes });
    assert.throws(
      () => inspectKnowledgeRuntimeV5(exotic),
      /Malformed V5 runtime diagnostics input\./
    );
  }
});
