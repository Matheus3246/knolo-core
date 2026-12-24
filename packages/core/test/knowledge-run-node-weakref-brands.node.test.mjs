import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createKnowledgeRunV1 } from '../dist/index.js';
import { DurableKnowledgeRunStoreV5 } from '../dist/node.js';

function stripProto(value) {
  return Object.setPrototypeOf(value, null);
}

test('DurableKnowledgeRunStoreV5.open rejects prototype-stripped WeakRef and FinalizationRegistry initial runs', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'knolo-run-weakref-'));
  try {
    const run = createKnowledgeRunV1({
      agentId: 'agent-1',
      imageStateRoot: 'sha256-' + 'a'.repeat(64),
      input: { task: 'test' },
      createdAt: 100,
    });
    for (const exotic of [
      stripProto(new WeakRef({})),
      stripProto(new FinalizationRegistry(() => {})),
    ]) {
      Object.assign(exotic, run);
      assert.throws(
        () =>
          DurableKnowledgeRunStoreV5.open(path.join(dir, 'run.knolo'), exotic),
        /Malformed V5 durable run/i
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
