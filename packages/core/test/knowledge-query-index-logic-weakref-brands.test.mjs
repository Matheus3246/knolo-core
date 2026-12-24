import assert from 'node:assert/strict';
import test from 'node:test';
import { candidateObjectIdsForKnowledgeQueryIndexV1 } from '../dist/knowledge_query_index_logic.js';

function stripProto(value) {
  return Object.setPrototypeOf(value, null);
}

test('candidateObjectIdsForKnowledgeQueryIndexV1 rejects prototype-stripped WeakRef, FinalizationRegistry, and revoked Proxies', () => {
  const validIndex = {
    kindPostings: { chunk: ['sha256-' + 'a'.repeat(64)] },
    fieldPostings: {},
    objectIds: ['sha256-' + 'a'.repeat(64)],
  };
  const validPlan = {
    version: 1,
    source: 'knowledge-image-v5',
    kind: 'chunk',
    filters: [],
    search: null,
    limit: 10,
  };
  assert.equal(
    candidateObjectIdsForKnowledgeQueryIndexV1(validIndex, validPlan).size,
    1
  );

  const { proxy: revoked, revoke } = Proxy.revocable({}, {});
  revoke();

  for (const exotic of [
    stripProto(new WeakRef({})),
    stripProto(new FinalizationRegistry(() => {})),
  ]) {
    Object.assign(exotic, validPlan);
    assert.throws(
      () => candidateObjectIdsForKnowledgeQueryIndexV1(validIndex, exotic),
      /Malformed V5 query index candidate inputs\./
    );
  }

  assert.throws(
    () => candidateObjectIdsForKnowledgeQueryIndexV1(revoked, validPlan),
    /Malformed V5 query index candidate inputs\./
  );
  assert.throws(
    () => candidateObjectIdsForKnowledgeQueryIndexV1(validIndex, revoked),
    /Malformed V5 query index candidate inputs\./
  );
});
