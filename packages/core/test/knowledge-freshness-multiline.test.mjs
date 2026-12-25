import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkKnowledgeFreshnessEntriesV1,
  extractFreshnessMetadataFromText,
} from '../dist/index.js';

const read = (...lines) =>
  extractFreshnessMetadataFromText(
    ['---', ...lines, '---', '', 'x'].join('\n')
  );

test('a folded owner is read from the lines below its key', () => {
  const expected = { owner: 'Ana Ruiz (Acme), Bo Lind (Acme)', source: 'crm' };
  for (const mark of ['>', '>-', '>+', '>2', '> # who to ask']) {
    assert.deepEqual(
      read(
        `owner: ${mark}`,
        '  Ana Ruiz (Acme),',
        '  Bo Lind (Acme)',
        'source: crm'
      ),
      expected,
      mark
    );
  }
  assert.equal(read('owner: >', '  Ana', '', '  Bo').owner, 'Ana Bo');
});

test('a literal block is read as one line', () => {
  assert.equal(
    read('source: |', '  https://example.com/a', '  https://example.com/b')
      .source,
    'https://example.com/a https://example.com/b'
  );
});

test('a list of owners is read with or without indentation', () => {
  for (const indent of ['', '  ']) {
    assert.deepEqual(
      read(
        'owner: # both',
        `${indent}- "Ana Ruiz"`,
        '',
        `${indent}- bo # on leave`,
        'source: crm'
      ),
      { owner: 'Ana Ruiz, bo', source: 'crm' }
    );
  }
  assert.equal(
    read('owner:', '- name: Ana', '  mail: a@example.com', '- name: Bo').owner,
    'name: Ana, name: Bo'
  );
});

test('an empty block is a missing owner', () => {
  const check = (...lines) =>
    checkKnowledgeFreshnessEntriesV1(
      [{ id: 'a.md', text: ['---', ...lines, '---', '', 'x'].join('\n') }],
      { asOf: '2026-12-25' }
    );
  for (const lines of [
    ['owner: >', 'source: crm'],
    ['owner: |', '', 'source: crm'],
    ['owner:', 'source: crm'],
    ['owner:', '  -', 'source: crm'],
  ]) {
    const { summary, entries } = check(...lines);
    assert.equal(summary.missingOwner, 1, lines.join('|'));
    assert.equal(entries[0].owner, null);
    assert.equal(entries[0].source, 'crm');
  }
  assert.equal(check('owner: >', '  Ana', 'source: crm').ok, true);
});

test('values on one line are read as before', () => {
  assert.deepEqual(
    read('owner: a > b', "source: '|'", 'claim_id: -', 'review_by: 2027-01-31'),
    { owner: 'a > b', source: '|', claimId: '-', reviewBy: '2027-01-31' }
  );
});
