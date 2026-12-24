import assert from 'node:assert/strict';
import test from 'node:test';
import { validateModelProposals } from '../dist/experimental/kar/authoring/model-proposals.js';
import {
  applyProducerDecisions,
  interpretRun,
} from '../dist/experimental/kar/authoring/proposals.js';

function stripProto(value) {
  return Object.setPrototypeOf(value, null);
}

test('KAR proposals interpretRun and applyProducerDecisions reject prototype-stripped exotic built-ins and revoked Proxies', () => {
  const created = validateModelProposals({
    output: {
      format: 'ceg-model-proposals-1',
      model: { id: 'm1', version: '1.0' },
      concepts: [],
      relations: [],
      bindings: [],
      aliases: [],
    },
  });
  assert.equal(created.ok, true);
  assert.notEqual(interpretRun(created.run), null);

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
    Object.assign(exotic, created.run);
    assert.equal(interpretRun(exotic), null);
    const decisionRes = applyProducerDecisions(exotic, {});
    assert.equal(decisionRes.ok, false);
  }

  assert.equal(interpretRun(revoked), null);
  assert.equal(applyProducerDecisions(revoked, {}).ok, false);
});
