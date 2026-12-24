import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendKnowledgeQueryHistoryV5,
  createKnowledgeQueryHistoryV5,
  verifyKnowledgeQueryHistoryV5,
} from '../dist/index.js';

function stripProto(value) {
  return Object.setPrototypeOf(value, null);
}

test('V5 query history rejects prototype-stripped exotic built-ins and revoked Proxies', () => {
  const valid = createKnowledgeQueryHistoryV5();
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
    Object.assign(exotic, {
      version: valid.version,
      entries: valid.entries,
      historyRoot: valid.historyRoot,
    });
    assert.throws(
      () => verifyKnowledgeQueryHistoryV5(exotic),
      /Malformed V5 query history\./
    );
    assert.throws(
      () => appendKnowledgeQueryHistoryV5(valid, exotic, 1),
      /Malformed V5 query result for history\./
    );
  }

  assert.throws(
    () => verifyKnowledgeQueryHistoryV5(revoked),
    /Malformed V5 query history\./
  );
  assert.throws(
    () => appendKnowledgeQueryHistoryV5(valid, revoked, 1),
    /Malformed V5 query result for history\./
  );
});
