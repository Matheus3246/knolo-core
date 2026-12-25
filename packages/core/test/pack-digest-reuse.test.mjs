import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPack,
  mountPack,
  packDigest,
  queryWithReceipt,
  verifyReceipt,
} from '../dist/index.js';
import { attachVqfLexicalIndex } from '../dist/compression/vqf1/postings.js';

const DOCS = [
  {
    id: 'returns',
    heading: 'Returns',
    namespace: 'shop',
    text: 'A refund is a reversed charge. See `./refunds.md`.',
  },
  { id: 'shipping', text: 'Shipping is free above 50 euros.' },
];

async function mount() {
  const src = await buildPack(DOCS, {
    semantic: {
      enabled: true,
      modelId: 'test',
      embeddings: [Float32Array.of(1, 2), Float32Array.of(2, 1)],
    },
  });
  const pack = attachVqfLexicalIndex(await mountPack({ src }));
  pack.meta.labels = { team: 'support' };
  return pack;
}

// A pack that packDigest has not seen yet, so nothing can be reused for it.
const digestFromScratch = (pack) => packDigest(structuredClone(pack));

test('an unchanged pack is serialized once for all its receipts', async (t) => {
  const pack = await mount();
  const stringify = t.mock.method(JSON, 'stringify');
  const packsWritten = () =>
    stringify.mock.calls.filter((call) => call.arguments[0]?.postings).length;

  const { receipt } = queryWithReceipt(pack, 'refund');
  assert.equal(packsWritten(), 1);
  queryWithReceipt(pack, 'shipping');
  verifyReceipt(receipt, pack);
  assert.equal(packsWritten(), 1);
  assert.equal(receipt.packDigest, digestFromScratch(pack));
});

const CHANGES = {
  'a block': (pack) => (pack.blocks[1] += '!'),
  'a new block': (pack) => pack.blocks.push('Extra.'),
  'a heading': (pack) => (pack.headings[1] = 'Shipping'),
  'a document id': (pack) => (pack.docIds[0] = 'refunds'),
  'a namespace': (pack) => (pack.namespaces[0] = null),
  'a token count': (pack) => (pack.blockTokenLens[0] += 1),
  'a chunk field': (pack) => (pack.chunks[0].fieldedText = 'other'),
  'a nested chunk field': (pack) => (pack.chunks[0].span.end -= 1),
  'a chunk list': (pack) => pack.chunks[0].paths.pop(),
  'a new chunk field': (pack) => (pack.chunks[1].extra = null),
  'a term id': (pack) => pack.lexicon.set('refund', 999),
  'a new term': (pack) => pack.lexicon.set('money', 1000),
  'the order of terms': (pack) => {
    const id = pack.lexicon.get('refund');
    pack.lexicon.delete('refund');
    pack.lexicon.set('refund', id);
  },
  'a posting': (pack) => (pack.postings[2] += 1),
  'the postings': (pack) => (pack.postings = pack.postings.slice(0, -1)),
  'the VQF index': (pack) => (pack.vqfLexicalIndex[9] ^= 1),
  'no VQF index': (pack) => delete pack.vqfLexicalIndex,
  'a vector': (pack) => (pack.semantic.vecs[3] ^= 1),
  'a vector scale': (pack) => (pack.semantic.scales[1] += 1),
  'no vectors': (pack) => (pack.semantic = undefined),
  'a claim': (pack) => (pack.claimGraph.nodes[0].label += 's'),
  'a claim source': (pack) => pack.claimGraph.edges[0].evidence.push(1),
  'nested metadata': (pack) => (pack.meta.labels.team = 'sales'),
  'the metadata order': (pack) => {
    const { version, ...rest } = pack.meta;
    pack.meta = { ...rest, version };
  },
};

for (const [name, change] of Object.entries(CHANGES)) {
  test(`a receipt stops matching after a change: ${name}`, async () => {
    const pack = await mount();
    const { receipt } = queryWithReceipt(pack, 'refund');
    verifyReceipt(receipt, pack);

    change(pack);
    assert.notEqual(packDigest(pack), receipt.packDigest);
    assert.equal(packDigest(pack), digestFromScratch(pack));
    assert.throws(() => verifyReceipt(receipt, pack), /digest mismatch/);
  });
}

test('sees a change in a Buffer, whose slices share their memory', async () => {
  const pack = await mount();
  pack.vqfLexicalIndex = Buffer.from(pack.vqfLexicalIndex);
  const before = packDigest(pack);
  pack.vqfLexicalIndex[9] ^= 1;
  assert.notEqual(packDigest(pack), before);
});

test('does not reuse the digest of a pack with values other than JSON data', async () => {
  const pack = await mount();
  pack.meta.builtAt = new Date(0);
  const before = packDigest(pack);
  pack.meta.builtAt.setFullYear(2000);
  assert.notEqual(packDigest(pack), before);
});
