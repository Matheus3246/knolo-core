import assert from 'node:assert/strict';
import test from 'node:test';
import { cegBindingId } from '../dist/experimental/kar/authoring/ids.js';

function stripProto(value) {
  return Object.setPrototypeOf(value, null);
}

test('cegBindingId rejects prototype-stripped WeakRef and FinalizationRegistry inputs', () => {
  const valid = {
    nodeId: 'n1',
    evidenceId: 'e1',
    requirements: ['r1'],
    authority: 1,
    unauthorized: null,
    validFrom: null,
    validUntil: null,
    provenance: null,
  };
  assert.equal(typeof cegBindingId(valid), 'string');

  for (const exotic of [
    stripProto(new WeakRef({})),
    stripProto(new FinalizationRegistry(() => {})),
  ]) {
    Object.assign(exotic, valid);
    assert.throws(() => cegBindingId(exotic), TypeError);
  }
});
