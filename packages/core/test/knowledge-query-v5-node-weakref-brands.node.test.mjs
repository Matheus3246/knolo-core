import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createKnowledgeImageV5 } from '../dist/index.js';
import { DurableKnowledgeQueryIndexStoreV5 } from '../dist/node.js';

function stripProto(value) {
  return Object.setPrototypeOf(value, null);
}

test('DurableKnowledgeQueryIndexStoreV5.open rejects prototype-stripped WeakRef and FinalizationRegistry image objects', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'knolo-qidx-weakref-'));
  try {
    const img = createKnowledgeImageV5({
      actor: 'test',
      sequence: 1,
      objects: [
        { kind: 'chunk', bytes: new TextEncoder().encode('alpha'), meta: {} },
      ],
    });
    for (const exotic of [
      stripProto(new WeakRef({})),
      stripProto(new FinalizationRegistry(() => {})),
    ]) {
      Object.assign(exotic, { bytes: img.bytes, stateRoot: img.stateRoot });
      assert.throws(
        () =>
          DurableKnowledgeQueryIndexStoreV5.open(
            path.join(dir, 'index.knolo'),
            exotic
          ),
        /Expected V5 image bytes/
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
