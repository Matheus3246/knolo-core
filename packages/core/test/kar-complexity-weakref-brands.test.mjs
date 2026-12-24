import assert from 'node:assert/strict';
import test from 'node:test';
import { createKnowledgeImageV5 } from '../dist/index.js';
import {
  cegNodeId,
  compileCegSource,
  parseCegSource,
} from '../dist/kar/authoring/index.js';
import { createKarSession, inspectKarComplexity } from '../dist/kar/index.js';

function stripProto(value) {
  return Object.setPrototypeOf(value, null);
}

test('inspectKarComplexity rejects prototype-stripped WeakRef and FinalizationRegistry sessions', () => {
  const image = createKnowledgeImageV5({
    actor: 'test',
    sequence: 1,
    objects: [
      {
        kind: 'chunk',
        bytes: new TextEncoder().encode('Alpha policy clause'),
        meta: { source: 'policy.md' },
      },
    ],
  });
  const parsed = parseCegSource(
    JSON.stringify({
      format: 'ceg-source-1',
      concepts: { alpha: {} },
      evidence: { e1: { source: 'policy.md' } },
      relations: [],
      bindings: [{ concept: 'alpha', evidence: 'e1', requirements: ['r1'] }],
      requirements: ['r1'],
    })
  );
  assert.equal(parsed.ok, true);
  const compiled = compileCegSource({ source: parsed.source, image: image.bytes });
  assert.equal(compiled.ok, true);
  const session = createKarSession({ image, graph: compiled.sidecar });
  const plan = {
    version: 'kar-plan-1',
    anchor: { mode: 'supplied', nodeIds: [cegNodeId('alpha')] },
    frontiers: [{ id: 'F_S', relation: 'supports', maxDepth: 1 }],
    requirements: [{ frontier: 'F_S', requirement: 'r1' }],
    cover: { mode: 'requirements', maxEvidence: 4 },
  };
  const valid = inspectKarComplexity(session, plan, 'alpha');
  assert.notEqual(valid.code, 'KAR_GRAPH_INVALID');

  for (const exotic of [
    stripProto(new WeakRef({})),
    stripProto(new FinalizationRegistry(() => {})),
  ]) {
    Object.assign(exotic, session);
    const out = inspectKarComplexity(exotic, plan, 'alpha');
    assert.equal(out.risk, 'unknown');
    assert.equal(out.code, 'KAR_GRAPH_INVALID');
  }
});
