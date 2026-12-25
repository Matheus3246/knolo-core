import { getTextDecoder, getTextEncoder } from '../utils/utf8.js';
import type { MemoryEngramV1, MemoryLinkV1 } from './engram.js';
import {
  createMemoryId,
  normalizeMemoryActor,
  normalizeMemoryInput,
  normalizeMemoryKind,
  normalizeMemoryNamespace,
  normalizeMemorySource,
  normalizeMemoryTimestamp,
} from './engram.js';
import {
  matchesMemoryLabels,
  validateMemoryLabels as validateMemoryLabelsInHostOrder,
} from './label.js';

export type MemoryOpV1 =
  | {
      op: 'remember';
      ts: number;
      actor: string;
      memory: MemoryEngramV1;
    }
  | {
      op: 'forget';
      ts: number;
      actor: string;
      id: string;
    }
  | {
      op: 'label';
      ts: number;
      actor: string;
      id: string;
      labels: string[];
    }
  | {
      op: 'link';
      ts: number;
      actor: string;
      from: string;
      to: string;
      relation: string;
      confidence?: number;
    };

export type MemoryLogV1 = { version: 1; ops: MemoryOpV1[] };

export function createMemoryLog(): MemoryLogV1 {
  return { version: 1, ops: [] };
}

export function appendMemoryOp(log: MemoryLogV1, op: MemoryOpV1): MemoryLogV1 {
  return { version: 1, ops: [...log.ops, op] };
}

export function mergeMemoryLogs(a: MemoryLogV1, b: MemoryLogV1): MemoryLogV1 {
  return { version: 1, ops: [...a.ops, ...b.ops].sort(compareMemoryOps) };
}

export function serializeMemoryLog(log: MemoryLogV1): Uint8Array {
  const enc = getTextEncoder();
  return enc.encode(JSON.stringify(normalizeMemoryLog(log)));
}

export function deserializeMemoryLog(data: Uint8Array): MemoryLogV1 {
  const dec = getTextDecoder();
  const parsed = JSON.parse(dec.decode(data));
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.ops)) {
    throw new Error('Invalid MemoryLog payload');
  }

  return normalizeMemoryLog({ version: 1, ops: parsed.ops as MemoryOpV1[] });
}

export function applyMemoryLog(log: MemoryLogV1): MemoryEngramV1[] {
  return replayMemoryLog(log).memories.slice();
}

/** A finished replay, kept so that one more op does not start from zero. */
export type MemoryReplay = {
  /** The ops in log order. */
  ops: MemoryOpV1[];
  records: Map<string, MemoryRecord>;
  /** What `applyMemoryLog()` returns for `ops`. */
  memories: MemoryEngramV1[];
  /** False when the log holds an op that remember() and the others never write. */
  extendable: boolean;
};

/** What the ops of one memory id add up to. Ops of other ids never change it. */
type MemoryRecord = {
  lastOp: MemoryOpV1;
  forgotten: boolean;
  memory?: MemoryEngramV1;
  // Labels and links from their own ops. Keep them after the memory exists:
  // merged logs can repeat its remember op, which rebuilds the memory.
  labels: Set<string>;
  links: Map<string, MemoryLinkV1>;
};

export function replayMemoryLog(log: MemoryLogV1): MemoryReplay {
  const ops = [...log.ops];
  const records = new Map<string, MemoryRecord>();
  let extendable = true;
  for (const op of [...ops].sort(compareMemoryOps)) {
    // A memory can be stored under an id that is not the id of its content, and
    // ops without a real time or actor have no fixed place in the order.
    if (
      applyMemoryOp(records, op) !== memoryOpTarget(op) ||
      !Number.isFinite(op.ts) ||
      typeof op.actor !== 'string'
    ) {
      extendable = false;
    }
  }
  const memories: MemoryEngramV1[] = [];
  for (const record of records.values()) {
    const memory = readMemoryRecord(record);
    if (memory) memories.push(memory);
  }
  return { ops, records, memories: memories.sort(compareMemories), extendable };
}

/**
 * Appends `op` to a replay, in place, with the result of a replay of the longer
 * log. Only the memory that the op is about is worked out again.
 */
export function extendMemoryReplay(
  replay: MemoryReplay,
  op: MemoryOpV1
): MemoryReplay {
  const { ops, records, memories } = replay;
  ops.push(op);
  if (!replay.extendable) return replayMemoryLog({ version: 1, ops });

  const id = memoryOpTarget(op);
  const before = records.get(id);
  if (before?.memory) {
    memories.splice(
      memories.findIndex((memory) => memory.id === id),
      1
    );
  }
  if (before && compareMemoryOps(before.lastOp, op) > 0) {
    // The op belongs before one that is already applied.
    records.delete(id);
    ops
      .filter((other) => memoryOpTarget(other) === id)
      .sort(compareMemoryOps)
      .forEach((other) => applyMemoryOp(records, other));
  } else if (applyMemoryOp(records, op) !== id) {
    return replayMemoryLog({ version: 1, ops });
  }

  const memory = readMemoryRecord(records.get(id)!);
  if (memory) {
    let at = memories.length;
    while (at > 0 && compareMemories(memories[at - 1], memory) > 0) at -= 1;
    memories.splice(at, 0, memory);
  }
  return replay;
}

function memoryOpTarget(op: MemoryOpV1): string {
  if (op.op === 'remember') return op.memory.id;
  return op.op === 'forget' || op.op === 'label' ? op.id : op.from;
}

/** Applies ops that arrive in replay order. Returns the id it applied `op` to. */
function applyMemoryOp(
  records: Map<string, MemoryRecord>,
  op: MemoryOpV1
): string {
  const target = memoryOpTarget(op);
  if (op.op !== 'forget' && records.get(target)?.forgotten) {
    records.get(target)!.lastOp = op;
    return target;
  }
  if (op.op === 'remember') {
    const memory = normalizeMemoryInput(op.memory, {
      actor: op.actor,
      ts: op.ts,
    });
    memoryRecord(records, memory.id, op).memory = memory;
    return memory.id;
  }
  if (op.op === 'forget') {
    const record = memoryRecord(records, target, op);
    record.forgotten = true;
    record.memory = undefined;
    record.labels.clear();
    record.links.clear();
    return target;
  }
  if (op.op === 'label') {
    const labels = validateMemoryLabelsInHostOrder(op.labels);
    const record = memoryRecord(records, target, op);
    for (const label of labels) record.labels.add(label);
    return target;
  }
  const link = createLink(op);
  memoryRecord(records, target, op).links.set(link.id, link);
  return target;
}

function memoryRecord(
  records: Map<string, MemoryRecord>,
  id: string,
  lastOp: MemoryOpV1
): MemoryRecord {
  let record = records.get(id);
  if (!record) {
    record = { lastOp, forgotten: false, labels: new Set(), links: new Map() };
    records.set(id, record);
  }
  record.lastOp = lastOp;
  return record;
}

function readMemoryRecord(record: MemoryRecord): MemoryEngramV1 | undefined {
  const { memory, labels, links } = record;
  if (!memory) return undefined;
  return {
    ...memory,
    labels: [...new Set([...memory.labels, ...labels])].sort(compareCodeUnits),
    links: [...links.values()].sort((a, b) => compareCodeUnits(a.id, b.id)),
  };
}

function compareMemories(a: MemoryEngramV1, b: MemoryEngramV1): number {
  return a.ts - b.ts || compareCodeUnits(a.id, b.id);
}

function normalizeMemoryLog(log: MemoryLogV1): MemoryLogV1 {
  const ops: MemoryOpV1[] = [];
  for (let i = 0; i < log.ops.length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(log.ops, i)) {
      throw new Error('Invalid MemoryOp payload');
    }
    ops.push(normalizeMemoryOp(log.ops[i]));
  }
  return {
    version: 1,
    ops: ops.sort(compareMemoryOps),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function ownField(obj: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function normalizeMemoryOp(op: MemoryOpV1): MemoryOpV1 {
  if (!isPlainObject(op)) {
    throw new Error('Invalid MemoryOp payload');
  }

  const record = op as Record<string, unknown>;
  const opKind = ownField(record, 'op');
  const rawTs = ownField(record, 'ts') as number;
  const rawActor = ownField(record, 'actor') as string;

  if (opKind === 'remember') {
    const memory = normalizeMemoryInput(
      ownField(record, 'memory') as MemoryEngramV1,
      {
        actor: rawActor,
        ts: rawTs,
      }
    );
    return {
      op: 'remember',
      ts: normalizeMemoryTimestamp(rawTs),
      actor: normalizeMemoryActor(rawActor),
      // normalizeMemoryInput() validates labels in host-locale order.
      memory: { ...memory, labels: [...memory.labels].sort(compareCodeUnits) },
    };
  }

  if (opKind === 'forget') {
    const ts = normalizeMemoryTimestamp(rawTs);
    const actor = normalizeMemoryActor(rawActor);
    if (!actor) {
      throw new Error('Memory actor must be a non-empty string.');
    }
    const id = ownField(record, 'id');
    if (typeof id !== 'string') {
      throw new Error('Memory id must be a string.');
    }
    return {
      op: 'forget',
      ts,
      actor,
      id,
    };
  }

  if (opKind === 'label') {
    const ts = normalizeMemoryTimestamp(rawTs);
    const actor = normalizeMemoryActor(rawActor);
    if (!actor) {
      throw new Error('Memory actor must be a non-empty string.');
    }
    const id = ownField(record, 'id');
    if (typeof id !== 'string') {
      throw new Error('Memory id must be a string.');
    }
    return {
      op: 'label',
      ts,
      actor,
      id,
      labels: validateMemoryLabelsInCodeUnitOrder(
        ownField(record, 'labels') as Parameters<
          typeof validateMemoryLabelsInHostOrder
        >[0]
      ),
    };
  }

  if (opKind === 'link') {
    const ts = normalizeMemoryTimestamp(rawTs);
    const actor = normalizeMemoryActor(rawActor);
    if (!actor) {
      throw new Error('Memory actor must be a non-empty string.');
    }
    const from = ownField(record, 'from');
    const to = ownField(record, 'to');
    if (typeof from !== 'string' || typeof to !== 'string') {
      throw new Error('Memory link endpoints must be strings.');
    }
    const relation = normalizeMemoryKind(ownField(record, 'relation') as string);
    if (!relation) {
      throw new Error('Memory link relation must be a non-empty string.');
    }
    const rawConfidence = ownField(record, 'confidence');
    let confidence: number | undefined;
    if (rawConfidence !== undefined) {
      if (typeof rawConfidence !== 'number' || !Number.isFinite(rawConfidence)) {
        throw new Error('Memory link confidence must be a finite number.');
      }
      const clamped = clamp01(rawConfidence);
      confidence = clamped === 0 ? 0 : clamped;
    }
    return {
      op: 'link',
      ts,
      actor,
      from,
      to,
      relation,
      confidence,
    };
  }

  throw new Error('Invalid MemoryOp payload');
}

// Order by UTF-16 code units, the same order as Array.prototype.sort() with no
// comparator. localeCompare() depends on the host's ICU locale, which would let
// the same input produce different results on different machines.
function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

// validateMemoryLabels() in label.ts sorts labels with localeCompare(), so sort
// its result again: normalized labels are serialized and must not depend on
// the host locale.
function validateMemoryLabelsInCodeUnitOrder(
  labels: Parameters<typeof validateMemoryLabelsInHostOrder>[0]
): string[] {
  return [...validateMemoryLabelsInHostOrder(labels)].sort(compareCodeUnits);
}

function compareMemoryOps(a: MemoryOpV1, b: MemoryOpV1): number {
  const tsA = a.ts;
  const tsB = b.ts;
  if (tsA !== tsB) return tsA - tsB;

  const actorCmp = compareCodeUnits(a.actor, b.actor);
  if (actorCmp !== 0) return actorCmp;

  const rankA = memoryOpRank(a.op);
  const rankB = memoryOpRank(b.op);
  if (rankA !== rankB) return rankA - rankB;

  return compareCodeUnits(
    stableSerializeMemoryOp(a),
    stableSerializeMemoryOp(b)
  );
}

function memoryOpRank(op: MemoryOpV1['op']): number {
  switch (op) {
    case 'remember':
      return 0;
    case 'label':
      return 1;
    case 'link':
      return 2;
    case 'forget':
      return 3;
  }
}

function stableSerializeMemoryOp(op: MemoryOpV1): string {
  if (op.op === 'remember') {
    const memory = op.memory;
    return [
      'remember',
      memory.id,
      memory.kind,
      memory.text,
      // Ops are compared before they are normalized, so their labels can be
      // in any order; sort them so the tie-break key is the same on every host.
      memory.labels.slice().sort(compareCodeUnits).join(','),
      memory.namespace ?? '',
      memory.source ?? '',
      memory.importance ?? '',
      memory.confidence ?? '',
    ].join('|');
  }

  if (op.op === 'forget') {
    return ['forget', op.id].join('|');
  }

  if (op.op === 'label') {
    return [
      'label',
      op.id,
      op.labels.slice().sort(compareCodeUnits).join(','),
    ].join('|');
  }

  return ['link', op.from, op.to, op.relation, op.confidence ?? ''].join('|');
}

function createLink(op: Extract<MemoryOpV1, { op: 'link' }>): MemoryLinkV1 {
  return {
    version: 1,
    id: createMemoryId({
      kind: 'link',
      text: [op.from, op.relation, op.to, op.confidence ?? ''].join('\u0001'),
      ts: op.ts,
      actor: op.actor,
    }),
    from: op.from,
    to: op.to,
    relation: op.relation,
    ts: op.ts,
    actor: op.actor,
    confidence: op.confidence,
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  // <= so that -0 also becomes a real 0.
  if (value <= 0) return 0;
  if (value > 1) return 1;
  return value;
}
