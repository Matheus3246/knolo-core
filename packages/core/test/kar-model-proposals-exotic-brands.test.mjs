import assert from 'node:assert/strict';
import test from 'node:test';
import { validateModelProposals } from '../dist/experimental/kar/authoring/model-proposals.js';

function stripProto(value) {
  return Object.setPrototypeOf(value, null);
}

test('validateModelProposals rejects prototype-stripped exotic built-ins and revoked Proxies', () => {
  const validPayload = {
    format: 'ceg-model-proposals-1',
    model: { id: 'm1', version: '1.0' },
    concepts: [],
    relations: [],
    bindings: [],
    aliases: [],
  };
  assert.equal(validateModelProposals({ output: validPayload }).ok, true);

  const { proxy: revoked, revoke } = Proxy.revocable({}, {});
  revoke();

  const exoticSamples = [
    stripProto(new WeakRef({})),
    stripProto(new FinalizationRegistry(() => {})),
    stripProto(new Map()),
    stripProto(new Set()),
    stripProto(new Date(0)),
    stripProto(new RegExp('a')),
    stripProto(Promise.resolve()),
    stripProto(new Error('boom')),
    stripProto(Object(Symbol('s'))),
    stripProto(Object(1n)),
  ];

  for (const exotic of exoticSamples) {
    Object.assign(exotic, validPayload);
    const res = validateModelProposals({ output: exotic });
    assert.equal(res.ok, false);
    assert.equal(res.diagnostics[0]?.code, 'CEG_PRODUCER_OUTPUT_INVALID');
  }

  const revokedTop = validateModelProposals(revoked);
  assert.equal(revokedTop.ok, false);
  assert.equal(revokedTop.diagnostics[0]?.code, 'CEG_PRODUCER_OUTPUT_INVALID');

  const revokedOut = validateModelProposals({ output: revoked });
  assert.equal(revokedOut.ok, false);
  assert.equal(revokedOut.diagnostics[0]?.code, 'CEG_PRODUCER_OUTPUT_INVALID');
});
