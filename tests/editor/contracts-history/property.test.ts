// The model of history applies the model operations itself, not through the store, so the store cannot vouch for
// itself.
import { runInNewContext } from 'node:vm';
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsBlock } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ContractCommand } from '@/common/types/editor/contract-commands';
import type { SchemaCommand } from '@/common/types/editor/schema-commands';
import {
  addContract,
  attachQueueMessage,
  duplicateContract,
  joinQueueMessage,
  moveContract,
  removeContract,
  setContractValue,
} from '@/model/contracts';
import { ModelError } from '@/model/ops';
import { applyCommand } from '@/editor/core/commands';
import { MERGE_WINDOW_MS, createEditorStore } from '@/editor/core/store';
import type { EditorStore } from '@/common/types/editor/store';
import { canon, createDoc as initialDoc, http, buildSchema as initialSchema } from './support';

function seededRandom(seed: number) {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;

    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

type Part = 'schema' | 'contracts';
interface ModelEntry {
  before: { schema: SchemaFile; doc: ContractsFile | null };
  after: { schema: SchemaFile; doc: ContractsFile | null };
  stampBefore: Partial<Record<Part, number>>;
  stampAfter: Partial<Record<Part, number>>;
  key: string | null;
  time: number;
}

function strip(schema: SchemaFile) {
  return {
    ...schema,
    edges: schema.edges.map((edge) => ({ ...edge, contractCount: undefined })),
  };
}

function reconcile(schema: SchemaFile, doc: ContractsFile): SchemaFile {
  return produce(schema, (draft) => {
    for (const editedDraft of draft.edges) {
      const count = (doc.edges[editedDraft.id] ?? []).length;

      if (count > 0) {
        editedDraft.contractCount = count;
      } else {
        delete editedDraft.contractCount;
      }
    }
  });
}

function modelContract(
  doc: ContractsFile,
  schema: SchemaFile,
  command: ContractCommand,
): ContractsFile {
  return produce(doc, (draft) => {
    switch (command.type) {
      case 'addContract':
        return addContract(draft, schema, command);
      case 'setContractValue':
        return setContractValue(draft, schema, command);
      case 'removeContract':
        return removeContract(draft, schema, command);
      case 'duplicateContract':
        return duplicateContract(draft, schema, command);
      case 'moveContract':
        return moveContract(draft, schema, command);
      case 'joinQueueMessage':
        return joinQueueMessage(draft, schema, command);
      case 'attachQueueMessage':
        return attachQueueMessage(draft, schema, command);
      default:
        throw new Error('not generated');
    }
  });
}

const SEQUENCES = 400;
const OPS = 40;
/**
 * A sequence takes milliseconds; the limit is that of ONE sequence and is there for a loop that never ends.
 * The timeout of `it` cannot interrupt synchronous code, `vm` can.
 */
const HANG_MS = 10_000;
/** The whole run: seconds on an idle machine, the room is for a loaded one. */
const RUN_MS = 120_000;

interface Parts {
  schema: SchemaFile;
  doc: ContractsFile | null;
}
type Phase = 'unloaded' | 'loading' | 'ready' | 'blocked';

interface Stats {
  release: number;
  releaseFalse: number;
  undoneContracts: number;
  settleForeign: number;
  merged: number;
  rejected: number;
  ready: number;
}

interface Run {
  random: () => number;
  pick: <Item>(list: readonly Item[]) => Item;
  time: number;
  store: EditorStore;
  stats: Stats;
  // ---- model
  schema: SchemaFile;
  phase: Phase;
  doc: ContractsFile | null;
  disk: ContractsFile;
  token: number;
  oldTokens: number[];
  known: Set<string>;
  undoStack: ModelEntry[];
  redoStack: ModelEntry[];
  stampNumber: number;
  current: Record<Part, number>;
  saved: Record<Part, number>;
  mergeTarget: ModelEntry | null;
  edgeN: number;
  trace: string[];
  forced: OpKind[];
  lastSet: ContractCommand | null;
}

type OpKind = 'c' | 's' | 'undo' | 'redo' | 'begin' | 'cancel' | 'settle' | 'release' | 'save';

const OP_KINDS: OpKind[] = [
  ...(['c', 'c', 'c', 'c', 's', 's'] as const),
  ...(['undo', 'undo', 'redo'] as const),
  ...(['begin', 'cancel', 'settle', 'settle', 'release', 'save'] as const),
];

function startRun(seed: number, stats: Stats): Run {
  const random = seededRandom(seed);
  const pick = <Item>(list: readonly Item[]): Item => list[Math.floor(random() * list.length)]!;
  const store = createEditorStore(initialSchema(), { now: () => run.time });
  const schema = initialSchema();
  const disk = initialDoc();

  (disk.edges as Record<string, unknown[]>).ghost = [http('g')];
  const run: Run = {
    random,
    pick,
    time: 1_000_000,
    store,
    stats,
    schema,
    phase: 'unloaded',
    doc: null,
    disk,
    token: 0,
    oldTokens: [],
    known: new Set(schema.edges.map((edge) => edge.id)),
    undoStack: [],
    redoStack: [],
    stampNumber: 0,
    current: { schema: 0, contracts: 0 },
    saved: { schema: 0, contracts: 0 },
    mergeTarget: null,
    edgeN: 0,
    trace: [],
    forced: random() < 0.7 ? ['begin', 'settle'] : [],
    lastSet: null,
  };

  return run;
}

function touches(entry: ModelEntry, part: Part) {
  return entry.stampAfter[part] !== undefined;
}

function learn(run: Run) {
  run.schema.edges.forEach((edge) => run.known.add(edge.id));
}

/** The entry the step joins: the same key within the merge window. */
function findMergeTarget(run: Run, key: string | null): ModelEntry | null {
  const target = run.mergeTarget;

  if (key === null || target?.key !== key || run.time - target.time > MERGE_WINDOW_MS) {
    return null;
  }

  return target;
}

function joinEntry(run: Run, target: ModelEntry, stampOf: Partial<Record<Part, number>>) {
  run.stats.merged += 1;

  for (const part of Object.keys(stampOf) as Part[]) {
    if (target.stampBefore[part] === undefined) {
      target.stampBefore[part] = run.current[part];
    }

    target.stampAfter[part] = stampOf[part];
  }

  target.time = run.time;
}

function pushEntry(
  run: Run,
  { after, key }: { after: Parts; key: string | null },
  stampOf: Partial<Record<Part, number>>,
) {
  run.redoStack = [];
  const before: Partial<Record<Part, number>> = {};

  for (const part of Object.keys(stampOf) as Part[]) {
    before[part] = run.current[part];
  }

  const entry: ModelEntry = {
    before: { schema: run.schema, doc: run.doc },
    after,
    stampBefore: before,
    stampAfter: stampOf,
    key,
    time: run.time,
  };

  run.undoStack.push(entry);
  run.mergeTarget = entry;
}

function record(run: Run, step: { after: Parts; key: string | null }, parts: Part[]) {
  const stampOf: Partial<Record<Part, number>> = {};

  for (const part of parts) {
    stampOf[part] = ++run.stampNumber;
  }

  const target = findMergeTarget(run, step.key);

  if (target) {
    joinEntry(run, target, stampOf);
    target.after = step.after;
  } else {
    pushEntry(run, step, stampOf);
  }

  for (const part of parts) {
    run.current[part] = stampOf[part]!;
  }

  run.schema = step.after.schema;
  run.doc = step.after.doc;
  learn(run);
}

// undo/redo in the model replay snapshots of the parts the entry touches (the index of the schema
// is outside the comparison: reconciliation moves it outside the history)
function walk(run: Run, entry: ModelEntry, side: 'before' | 'after') {
  if (touches(entry, 'schema')) {
    run.schema = entry[side].schema;
  }

  if (touches(entry, 'contracts')) {
    run.doc = entry[side].doc;
  }

  for (const part of ['schema', 'contracts'] as Part[]) {
    const value = side === 'before' ? entry.stampBefore[part] : entry.stampAfter[part];

    if (value !== undefined) {
      run.current[part] = value;
    }
  }

  learn(run);
}

function needsDoc(run: Run) {
  const isHeldByHistory = [...run.undoStack, ...run.redoStack].some((entry) =>
    touches(entry, 'contracts'),
  );

  return isHeldByHistory || run.current.contracts !== run.saved.contracts;
}

function pickContractCommand(run: Run): ContractCommand {
  const { pick, random } = run;
  const edges = run.doc ? Object.keys(run.doc.edges) : ['web'];
  const edgeId = pick([...edges, 'web', 'out']);
  const ids = run.doc
    ? (run.doc.edges[edgeId] ?? []).map((contract) => (contract as { id: string }).id)
    : [];
  const cid = ids.length ? pick([...ids, 'zz']) : 'zz';
  const index = ++run.edgeN;
  const picked: ContractCommand = pick<ContractCommand>([
    {
      type: 'setContractValue',
      edgeId,
      contractId: cid,
      path: [pick(['description', 'title'])],
      value: pick(['', 'x', 'xy', 'y']),
    },
    {
      type: 'setContractValue',
      edgeId,
      contractId: cid,
      path: ['description'],
      value: `v${index}`,
    },
    {
      type: 'addContract',
      edgeId: pick(['web', 'plain']),
      contract: http(`n${index}`) as never,
    },
    { type: 'removeContract', edgeId, contractId: cid },
    {
      type: 'duplicateContract',
      edgeId,
      contractId: cid,
      newId: `d${index}`,
      titleSuffix: '(copy)',
      queueNameSuffix: 'Copy',
    },
    { type: 'moveContract', edgeId, contractId: cid, to: 0 },
    { type: 'joinQueueMessage', edgeId: 'pay', contractId: 'c' },
    {
      type: 'attachQueueMessage',
      edgeId: 'pay',
      newId: `q${index}`,
      source: { edgeId: 'out', contractId: 'a' },
      role: 'publishes',
    },
  ]);

  const command =
    run.lastSet !== null && random() < 0.35
      ? ({ ...run.lastSet, value: `t${index}` } as ContractCommand)
      : picked;

  if (command.type === 'setContractValue') {
    run.lastSet = command;
  }

  return command;
}

/** The document after the command by the model alone, or the code of its refusal. */
function predict(run: Run, command: ContractCommand) {
  if (run.phase !== 'ready') {
    return { next: null, expectedError: 'contracts_unavailable' };
  }

  try {
    return { next: modelContract(run.doc!, run.schema, command), expectedError: null };
  } catch (error) {
    if (!(error instanceof ModelError)) {
      throw error;
    }

    return { next: null, expectedError: error.code };
  }
}

function recordContractStep(run: Run, command: ContractCommand, next: ContractsFile) {
  const nextSchema = reconcile(run.schema, next);
  const parts: Part[] = ['contracts'];

  if (JSON.stringify(nextSchema.edges) !== JSON.stringify(run.schema.edges)) {
    parts.push('schema');
  }

  const key =
    command.type === 'setContractValue'
      ? JSON.stringify([command.edgeId, command.contractId, command.path])
      : null;

  record(run, { after: { schema: nextSchema, doc: next }, key }, parts);
}

function contractOp(run: Run) {
  const editorState = run.store.getState();
  const command = pickContractCommand(run);

  run.trace.push(JSON.stringify(command));
  const { next, expectedError } = predict(run, command);
  const result = editorState.dispatch(command);

  if (expectedError !== null) {
    run.stats.rejected += 1;
    expect(result.ok, run.trace.join(' ')).toBe(false);
    expect(!result.ok && result.error.code).toBe(expectedError);

    return;
  }

  expect(result.ok, run.trace.join(' ')).toBe(true);

  if (next !== run.doc) {
    recordContractStep(run, command, next!);
  }
}

function schemaOp(run: Run) {
  const { pick } = run;
  const editorState = run.store.getState();
  const edges = run.schema.edges.map((edge) => edge.id);
  const index = ++run.edgeN;
  const command: SchemaCommand = pick<SchemaCommand>([
    { type: 'renameSchema', name: pick(['A', 'B', 'Overview']) },
    { type: 'removeEdges', ids: edges.length ? [pick(edges)] : [] },
    {
      type: 'addEdge',
      args: { id: `x${index}`, type: 'http', from: 'order', to: 'billing' },
    },
    { type: 'moveNodes', moves: [{ id: 'pay', x: index, y: index }] },
  ]);

  run.trace.push(JSON.stringify(command));
  const next = produce(run.schema, (editedDraft) => applyCommand(editedDraft, command));
  const result = editorState.dispatch(command);

  expect(result.ok).toBe(true);

  if (next !== run.schema) {
    const key = command.type === 'renameSchema' ? 'rename' : null;

    record(run, { after: { schema: next, doc: run.doc }, key }, ['schema']);
  }
}

function undoOp(run: Run) {
  const editorState = run.store.getState();
  const entry = run.undoStack.pop();

  expect(() => editorState.undo()).not.toThrow();

  if (entry) {
    if (touches(entry, 'contracts')) {
      run.stats.undoneContracts += 1;
      // an undoable contract step implies a held document
      expect(run.phase, run.trace.join(' ')).toBe('ready');
    }

    run.redoStack.push(entry);
    walk(run, entry, 'before');
  }

  run.mergeTarget = null;
}

function redoOp(run: Run) {
  const editorState = run.store.getState();
  const entry = run.redoStack.pop();

  expect(() => editorState.redo()).not.toThrow();

  if (entry) {
    if (touches(entry, 'contracts')) {
      expect(run.phase).toBe('ready');
    }

    run.undoStack.push(entry);
    walk(run, entry, 'after');
  }
}

function beginOp(run: Run) {
  const got = run.store.getState().beginContractsLoad();

  if (run.phase === 'unloaded' || run.phase === 'blocked') {
    run.token += 1;
    run.phase = 'loading';
  }

  expect(got).toBe(run.token);
  run.oldTokens.push(run.token);
}

function cancelOp(run: Run) {
  run.store.getState().cancelContractsLoad();

  if (run.phase === 'loading') {
    run.token += 1;
    run.phase = 'unloaded';
  }
}

function loadedAs(run: Run, resourceKind: 'doc' | 'absent' | 'blocked') {
  if (resourceKind === 'doc') {
    return { kind: 'doc' as const, doc: run.disk };
  }

  if (resourceKind === 'absent') {
    return { kind: 'absent' as const, path: 'p' };
  }

  const block: ContractsBlock = { code: 'io', path: 'p' };

  return { kind: 'blocked' as const, block };
}

/** The document the model holds after a load: the records of edges it has never seen are dropped. */
function heldDoc(run: Run, resourceKind: 'doc' | 'absent'): ContractsFile {
  if (resourceKind === 'absent') {
    return { formatVersion: 1, schemaId: run.schema.id, edges: {} } as ContractsFile;
  }

  const edges = Object.entries(run.disk.edges).filter(([id]) => run.known.has(id));

  return { ...run.disk, edges: Object.fromEntries(edges) };
}

function countContracts(schema: SchemaFile) {
  let total = 0;

  for (const edge of schema.edges) {
    total += edge.contractCount ?? 0;
  }

  return total;
}

function settleModel(run: Run, resourceKind: 'doc' | 'absent' | 'blocked') {
  const isLost = resourceKind === 'absent' && countContracts(run.schema) > 0;

  if (resourceKind === 'blocked' || isLost) {
    run.phase = 'blocked';

    return;
  }

  run.phase = 'ready';
  run.stats.ready += 1;
  run.doc = heldDoc(run, resourceKind);
  run.schema = reconcile(run.schema, run.doc);
}

function pickToken({ pick, token, oldTokens }: Run) {
  const stale = oldTokens.length ? pick(oldTokens) : 0;

  return pick([token, token, token - 1, stale]);
}

function settleOp(run: Run, isForced: boolean) {
  const { pick, token } = run;
  const styleToken = isForced ? token : pickToken(run);
  const resourceKind = isForced
    ? ('doc' as const)
    : pick(['doc', 'doc', 'doc', 'absent', 'blocked'] as const);

  run.store.getState().settleContractsLoad(styleToken, loadedAs(run, resourceKind));

  if (run.phase === 'loading' && styleToken === token) {
    settleModel(run, resourceKind);
  } else {
    run.stats.settleForeign += 1;
  }
}

function releaseOp(run: Run) {
  const isTrueExpected = run.phase !== 'ready' || !needsDoc(run);

  const isReleased = run.store.getState().releaseContracts();

  run.stats.release += 1;

  if (!isReleased) {
    run.stats.releaseFalse += 1;
  }

  expect(isReleased, run.trace.join(' ')).toBe(isTrueExpected);

  if (run.phase === 'ready' && isTrueExpected) {
    run.schema = reconcile(run.schema, run.doc!);
    run.phase = 'unloaded';
    run.doc = null;
  }
}

function saveOp(run: Run) {
  const part = run.pick<Part>(['schema', 'contracts']);

  run.store.getState().markSaved(part);
  run.saved[part] = run.current[part];

  if (part === 'contracts' && run.phase === 'ready') {
    run.disk = run.doc!;
  }

  if (run.mergeTarget && touches(run.mergeTarget, part)) {
    run.mergeTarget = null;
  }
}

function runOp(run: Run) {
  run.time += run.pick([0, 10, 300, MERGE_WINDOW_MS, MERGE_WINDOW_MS + 1, 5000]);
  const forcedKind = run.forced.shift();
  const kind = forcedKind ?? run.pick(OP_KINDS);
  const ops: Record<OpKind, () => void> = {
    c: () => contractOp(run),
    s: () => schemaOp(run),
    undo: () => undoOp(run),
    redo: () => redoOp(run),
    begin: () => beginOp(run),
    cancel: () => cancelOp(run),
    settle: () => settleOp(run, forcedKind !== undefined),
    release: () => releaseOp(run),
    save: () => saveOp(run),
  };

  run.trace.push(kind);
  ops[kind]();
}

function expectSameAsModel(run: Run, where: string) {
  // ---- compare the store with the model after every op
  const state = run.store.getState();

  expect(state.contracts.kind, where).toBe(run.phase);

  if (run.phase === 'ready') {
    const doc = (state.contracts as { doc: ContractsFile }).doc;

    expect(canon(doc), where).toBe(canon(run.doc!));

    for (const edge of state.schema.edges) {
      expect(edge.contractCount ?? 0, `${where} index ${edge.id}`).toBe(
        (doc.edges[edge.id] ?? []).length,
      );
    }
  }

  expect(strip(state.schema), where).toEqual(strip(run.schema));
  expect([state.canUndo, state.canRedo], where).toEqual([
    run.undoStack.length > 0,
    run.redoStack.length > 0,
  ]);
  expect([state.hasUnsavedSchema, state.hasUnsavedContracts], where).toEqual([
    run.current.schema !== run.saved.schema,
    run.current.contracts !== run.saved.contracts,
  ]);
}

// the end of a sequence: undo to the bottom never throws and every part comes back
function expectUnwound(run: Run) {
  while (run.store.getState().canUndo) {
    const entry = run.undoStack.pop()!;

    expect(() => run.store.getState().undo()).not.toThrow();
    walk(run, entry, 'before');
  }

  expect(strip(run.store.getState().schema)).toEqual(strip(run.schema));

  if (run.phase === 'ready') {
    expect(canon((run.store.getState().contracts as { doc: ContractsFile }).doc)).toBe(
      canon(run.doc!),
    );
  }
}

function runSequence(seed: number, stats: Stats) {
  const run = startRun(seed, stats);

  for (let i = 0; i < OPS; i += 1) {
    runOp(run);
    expectSameAsModel(run, `seed ${seed} op ${i}: ${run.trace.join(' ')}`);
  }

  expectUnwound(run);
}

describe('P1 (Р-14, С-11) random sequences against an own model', { timeout: RUN_MS }, () => {
  it(`${SEQUENCES} sequences x ${OPS} ops: undo never throws or loses an edit; release only when nothing needs the document`, () => {
    const stats = {
      release: 0,
      releaseFalse: 0,
      undoneContracts: 0,
      settleForeign: 0,
      merged: 0,
      rejected: 0,
      ready: 0,
    };

    for (let seed = 1; seed <= SEQUENCES; seed += 1) {
      try {
        runInNewContext('run()', { run: () => runSequence(seed, stats) }, { timeout: HANG_MS });
      } catch (error) {
        expect((error as { code?: string }).code, `seed ${seed} never ended`).not.toBe(
          'ERR_SCRIPT_EXECUTION_TIMEOUT',
        );

        throw error;
      }
    }

    // control: the population exercised the risks
    expect(stats.releaseFalse).toBeGreaterThan(50);
    expect(stats.release - stats.releaseFalse).toBeGreaterThan(50);
    expect(stats.undoneContracts).toBeGreaterThan(100);
    expect(stats.merged).toBeGreaterThan(10);
    expect(stats.settleForeign).toBeGreaterThan(50);
  });
});
