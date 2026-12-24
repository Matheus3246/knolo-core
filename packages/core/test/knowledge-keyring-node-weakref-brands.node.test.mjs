import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DurableAuthorityKeyringStoreV5 } from '../dist/node.js';

function stripProto(value) {
  return Object.setPrototypeOf(value, null);
}

test('DurableAuthorityKeyringStoreV5.open rejects prototype-stripped WeakRef and FinalizationRegistry initial keyrings', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'knolo-keyring-weakref-'));
  try {
    const keyring = {
      version: 1,
      sequence: 0,
      keys: [],
      rotations: [],
    };
    for (const exotic of [
      stripProto(new WeakRef({})),
      stripProto(new FinalizationRegistry(() => {})),
    ]) {
      Object.assign(exotic, keyring);
      assert.throws(
        () =>
          DurableAuthorityKeyringStoreV5.open(
            path.join(dir, 'keyring.knolo'),
            exotic
          ),
        /Malformed V5 authority keyring/i
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
