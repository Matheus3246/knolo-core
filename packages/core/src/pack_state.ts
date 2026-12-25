/*
 * pack_state.ts
 *
 * Remembers the content of a mounted pack, to tell later whether any part that
 * `packDigest` covers has changed.
 */

import type { Pack } from './pack.runtime.js';

type NumberArray = ArrayLike<number> & ArrayBufferView;

// Mark where a list or an object starts, so different trees never give the
// same parts.
const LIST = Symbol('list');
const RECORD = Symbol('record');

// Unlike Buffer.prototype.slice, this always copies.
const copyNumbers = Uint8Array.prototype.slice as (
  this: NumberArray
) => NumberArray;

export class PackState {
  private constructor(private readonly parts: readonly unknown[]) {}

  /**
   * Strings are kept by reference and the rest is copied. Returns undefined for
   * a pack with values other than JSON data, which can change unseen.
   */
  static of(pack: Pack): PackState | undefined {
    const parts: unknown[] = [];
    const complete = visitParts(digestInputs(pack), (part) => {
      parts.push(
        ArrayBuffer.isView(part) ? copyNumbers.call(part as NumberArray) : part
      );
      return true;
    });
    return complete ? new PackState(parts) : undefined;
  }

  matches(pack: Pack): boolean {
    const { parts } = this;
    let at = 0;
    const same = visitParts(digestInputs(pack), (part) => {
      const known = parts[at++];
      return (
        Object.is(part, known) ||
        (ArrayBuffer.isView(part) &&
          ArrayBuffer.isView(known) &&
          sameNumbers(part as NumberArray, known as NumberArray))
      );
    });
    return same && at === parts.length;
  }
}

/** Every field that `packDigest` reads. */
function digestInputs(pack: Pack): unknown[] {
  return [
    pack.meta,
    pack.blocks,
    pack.headings,
    pack.docIds,
    pack.namespaces,
    pack.blockTokenLens,
    pack.chunks,
    pack.lexicon,
    pack.postings,
    pack.vqfLexicalIndex,
    pack.semantic,
    pack.claimGraph,
  ];
}

/**
 * Calls `visit` for each part of `value` in a fixed order. Stops with false when
 * `visit` returns false or a part is not JSON data, a typed array or a map.
 */
function visitParts(
  value: unknown,
  visit: (part: unknown) => boolean
): boolean {
  if (
    value === null ||
    typeof value !== 'object' ||
    ArrayBuffer.isView(value)
  ) {
    return visit(value);
  }
  if (typeof (value as { toJSON?: unknown }).toJSON === 'function')
    return false;
  if (Array.isArray(value)) {
    if (!visit(LIST) || !visit(value.length)) return false;
    for (let i = 0; i < value.length; i++) {
      if (!visitParts(value[i], visit)) return false;
    }
    return true;
  }
  if (value instanceof Map) {
    if (!visit(RECORD) || !visit(value.size)) return false;
    for (const [key, entry] of value) {
      if (!visitParts(key, visit) || !visitParts(entry, visit)) return false;
    }
    return true;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const keys = Object.keys(value);
  if (!visit(RECORD) || !visit(keys.length)) return false;
  for (const key of keys) {
    if (!visit(key)) return false;
    if (!visitParts((value as Record<string, unknown>)[key], visit))
      return false;
  }
  return true;
}

function sameNumbers(left: NumberArray, right: NumberArray): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}
