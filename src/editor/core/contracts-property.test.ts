import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { contractCount } from '@/model/contracts';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import { MERGE_WINDOW_MS, createEditorStore } from './store';
import {
  createClock,
  contractsDoc,
  contractsSchema,
  createField,
  http,
  messageContract,
  readyDoc,
  readyStore,
} from './test-support';

// The generators are seeded, so a failure repeats: the message names the seed and the step.

type Random = () => number;

function seededRandom(seed: number): Random {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;

    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function nextInteger(random: Random, limit: number) {
  return Math.floor(random() * limit);
}

function pick<Item>(random: Random, items: readonly Item[]): Item {
  return items[nextInteger(random, items.length)]!;
}

function chance(random: Random, probability: number) {
  return random() < probability;
}

/** The schema as the writer writes it, without the index: the index is checked on its own. */
function schemaText(schema: SchemaFile): string {
  const file = JSON.parse(serializeSchema(schema)) as { edges: Record<string, unknown>[] };

  for (const edge of file.edges) {
    delete edge['contractCount'];
  }

  return JSON.stringify(file);
}

type Records = Record<string, unknown>[];

function recordsOf(doc: ContractsFile, edgeId: string): Records {
  return (doc.edges[edgeId] ?? []) as Records;
}

interface ContractTarget {
  edgeId: string;
  contractId: string;
}

interface CommandSources {
  schema: SchemaFile;
  doc: ContractsFile;
  id: () => string;
}

function randomNewContract(random: Random, edgeType: string, id: () => string) {
  if (edgeType === 'http') {
    return http(id(), { title: pick(random, ['List', 'Get', 'Put']) });
  }

  return messageContract({
    id: id(),
    name: pick(random, ['Created', 'Paid', '']),
    direction: pick(random, ['forward', 'backward']),
    extra: {
      channel: pick(random, ['orders', 'audit']),
      title: 'T',
      payload: [createField(id())],
    },
  });
}

function contractTargets(doc: ContractsFile, edgeIds: string[]): ContractTarget[] {
  return edgeIds.flatMap((edgeId) =>
    recordsOf(doc, edgeId).map((contract) => ({ edgeId, contractId: String(contract['id']) })),
  );
}

function randomContractCommand(random: Random, { schema, doc, id }: CommandSources): EditorCommand {
  const edgeIds = schema.edges.map((schemaEdge) => schemaEdge.id);
  const edgeId = pick(random, edgeIds);
  const edge = schema.edges.find((schemaEdge) => schemaEdge.id === edgeId)!;
  const existing = contractTargets(doc, edgeIds);
  const target = existing.length === 0 ? null : pick(random, existing);
  const kind = nextInteger(random, 11);

  if (target === null || kind === 0) {
    return { type: 'addContract', edgeId, contract: randomNewContract(random, edge.type, id) };
  }

  // the kinds from 1 to 9 change one contract, the last one shares a queue message
  if (kind <= 3) {
    return {
      type: 'setContractValue',
      ...target,
      path: [pick(random, ['title', 'description', 'name', 'channel'])],
      value: pick(random, ['', 'x', 'y', 'Created', 'Paid', 'orders']),
    };
  }

  if (kind === 4) {
    return { type: 'removeContract', ...target };
  }

  if (kind <= 6) {
    return randomPlaceCommand(random, { doc, target, kind, id });
  }

  if (kind === 7) {
    return { type: 'addContractPart', ...target, path: ['payload'], part: createField(id()) };
  }

  return kind <= 9
    ? randomPartCommand(random, { doc, target, kind })
    : randomQueueCommand(random, { edgeIds, target, id });
}

interface PlaceSources extends PartSources {
  id: () => string;
}

function randomPlaceCommand(random: Random, sources: PlaceSources): EditorCommand {
  const { doc, target, kind, id } = sources;

  if (kind === 5) {
    return {
      type: 'duplicateContract',
      ...target,
      newId: id(),
      titleSuffix: '(copy)',
      queueNameSuffix: 'Copy',
    };
  }

  const to = nextInteger(random, recordsOf(doc, target.edgeId).length + 1);

  return { type: 'moveContract', ...target, to };
}

interface PartSources {
  doc: ContractsFile;
  target: ContractTarget;
  kind: number;
}

function randomPartCommand(random: Random, { doc, target, kind }: PartSources): EditorCommand {
  const payload = (recordsOf(doc, target.edgeId).find(
    (contract) => contract['id'] === target.contractId,
  )?.['payload'] ?? []) as Records;
  const part = payload.length === 0 ? null : pick(random, payload);
  const partId = part === null ? 'none' : String(part['id']);

  if (kind === 8) {
    return { type: 'removeContractPart', ...target, path: ['payload'], partId };
  }

  const to = nextInteger(random, payload.length + 1);

  return { type: 'moveContractPart', ...target, path: ['payload'], partId, to };
}

interface QueueSources {
  edgeIds: string[];
  target: ContractTarget;
  id: () => string;
}

function randomQueueCommand(random: Random, { edgeIds, target, id }: QueueSources): EditorCommand {
  if (chance(random, 0.5)) {
    return { type: 'joinQueueMessage', ...target };
  }

  return {
    type: 'attachQueueMessage',
    edgeId: pick(random, edgeIds),
    newId: id(),
    source: target,
    role: pick(random, ['publishes', 'reads'] as const),
  };
}

function randomEdgeRemoval(random: Random, schema: SchemaFile, id: () => string): EditorCommand {
  if (schema.edges.length === 0) {
    return { type: 'renameSchema', name: `N${id()}` };
  }

  const edgeIds = schema.edges.map((schemaEdge) => schemaEdge.id);

  return { type: 'removeEdges', ids: [pick(random, edgeIds)] };
}

function randomSchemaCommand(random: Random, schema: SchemaFile, id: () => string): EditorCommand {
  const nodeIds = schema.nodes.map((node) => node.id);

  switch (nextInteger(random, 5)) {
    case 0:
      return {
        type: 'moveNodes',
        moves: [
          { id: pick(random, nodeIds), x: nextInteger(random, 99), y: nextInteger(random, 99) },
        ],
      };
    case 1:
      return { type: 'renameSchema', name: `N${id()}` };
    case 2:
      return { type: 'updateNode', id: pick(random, nodeIds), patch: { name: `n${id()}` } };
    case 3:
      return randomEdgeRemoval(random, schema, id);
    default:
      return {
        type: 'addEdge',
        args: {
          id: `ne_${id()}`,
          type: 'http',
          from: pick(random, nodeIds),
          to: pick(random, nodeIds),
        },
      };
  }
}

const SEQUENCES = 400;
const STEPS = 45;

interface HistoryState {
  schema: string;
  contracts: string;
}

interface Coverage {
  sequences: number;
  steps: number;
  contractSteps: number;
  undoOfContractStep: number;
  releaseTrue: number;
  releaseFalse: number;
  releaseTrueAfterContractEdit: number;
  reloaded: number;
  cancelled: number;
  lateSettle: number;
  refused: number;
  missing: number;
}

interface Sequence {
  random: Random;
  id: () => string;
  store: EditorStore;
  coverage: Coverage;
  diskDoc: ContractsFile;
  diskText: string;
  token: number | null;
  staleToken: number | null;
  hasBeenEdited: boolean;
  // the model of the history: every state a reader of the history can reach, and where we stand
  reachable: HistoryState[];
  at: number;
}

type SequenceStep = (sequence: Sequence, note: string) => void;

function docOf({ store }: Sequence): ContractsFile | null {
  const { contracts } = store.getState();

  return contracts.kind === 'ready' ? contracts.doc : null;
}

function contractsTextOf(sequence: Sequence) {
  const current = docOf(sequence);

  return current === null ? sequence.diskText : serializeContracts(current);
}

function textsOf(sequence: Sequence): [string, string] {
  return [schemaText(sequence.store.getState().schema), contractsTextOf(sequence)];
}

function record(sequence: Sequence) {
  sequence.reachable.length = sequence.at + 1;
  const [schema, contracts] = textsOf(sequence);

  sequence.reachable.push({ schema, contracts });
  sequence.at += 1;
}

function restartHistory(sequence: Sequence) {
  const schema = schemaText(sequence.store.getState().schema);

  sequence.at = 0;
  sequence.reachable.length = 0;
  sequence.reachable.push({ schema, contracts: sequence.diskText });
}

function load(sequence: Sequence) {
  const state = sequence.store.getState();

  const token = state.beginContractsLoad();

  sequence.token = token;

  return token;
}

function contractStep(sequence: Sequence, note: string) {
  const { random, store, id, coverage } = sequence;
  const state = store.getState();
  const current = docOf(sequence);

  if (current === null) {
    const result = state.dispatch({ type: 'addContract', edgeId: 'web', contract: http('z') });

    expect(result.ok, note).toBe(false);
    coverage.refused += 1;

    return;
  }

  const before = [schemaText(state.schema), serializeContracts(current)];
  const command = randomContractCommand(random, { schema: state.schema, doc: current, id });
  const result = state.dispatch(command);
  const after = textsOf(sequence);

  if (!result.ok) {
    expect(after, `${note}: a refused command changes nothing`).toEqual(before);
  } else if (after[0] !== before[0] || after[1] !== before[1]) {
    record(sequence);
    coverage.contractSteps += 1;
    sequence.hasBeenEdited = true;
  }
}

function schemaStep(sequence: Sequence, note: string) {
  const { random, store, id } = sequence;
  const state = store.getState();
  const before = textsOf(sequence);
  const result = state.dispatch(randomSchemaCommand(random, state.schema, id));
  const after = textsOf(sequence);

  if (!result.ok) {
    expect(after, note).toEqual(before);
  } else if (after[0] !== before[0]) {
    record(sequence);
  }

  expect(after[1], `${note}: a schema command leaves the contracts`).toBe(before[1]);
}

function undoStep(sequence: Sequence) {
  const { reachable, at, coverage, store } = sequence;

  if (at > 0 && reachable[at - 1]!.contracts !== reachable[at]!.contracts) {
    coverage.undoOfContractStep += 1;
  }

  store.getState().undo();

  if (at > 0) {
    sequence.at -= 1;
  }
}

function redoStep(sequence: Sequence) {
  sequence.store.getState().redo();

  if (sequence.at < sequence.reachable.length - 1) {
    sequence.at += 1;
  }
}

function beginLoadStep(sequence: Sequence) {
  const state = sequence.store.getState();

  if (state.contracts.kind !== 'unloaded' && state.contracts.kind !== 'blocked') {
    state.beginContractsLoad();

    return;
  }

  if (chance(sequence.random, 0.3) && sequence.token !== null) {
    sequence.staleToken = sequence.token;
  }

  load(sequence);
}

function settleLoadedDoc(sequence: Sequence, token: number, note: string) {
  const { store, coverage, diskDoc } = sequence;

  store.getState().settleContractsLoad(token, { kind: 'doc', doc: structuredClone(diskDoc) });
  coverage.reloaded += 1;
  expect(contractsTextOf(sequence), `${note}: the load gives the disk`).toBe(sequence.diskText);
}

function settleAbsent(sequence: Sequence, token: number, note: string) {
  const { store, coverage } = sequence;
  const { schema } = store.getState();
  const hasIndex = schema.edges.some((schemaEdge) => contractCount(schemaEdge) > 0);

  store.getState().settleContractsLoad(token, { kind: 'absent', path: 'c.json' });

  if (store.getState().contracts.kind === 'blocked') {
    coverage.missing += 1;
  }

  expect(store.getState().contracts.kind === 'blocked', note).toBe(hasIndex);

  if (!hasIndex) {
    expect(docOf(sequence), note).not.toBeNull();
  }
}

function settleBlocked({ store }: Sequence, token: number, note: string) {
  store.getState().settleContractsLoad(token, {
    kind: 'blocked',
    block: { code: 'corrupt', path: 'p' },
  });
  expect(store.getState().contracts.kind, note).toBe('blocked');
}

// an absent file with no index: the memory has the empty document, and so does the model
function takeLoadedAsDisk(sequence: Sequence) {
  const loaded = docOf(sequence);

  if (loaded === null || serializeContracts(loaded) === sequence.diskText) {
    return;
  }

  sequence.diskDoc = structuredClone(loaded);
  sequence.diskText = serializeContracts(loaded);

  for (const state of sequence.reachable) {
    state.contracts = sequence.diskText;
  }
}

function settleStep(sequence: Sequence, note: string) {
  const { token, store, random } = sequence;

  if (token === null || store.getState().contracts.kind !== 'loading') {
    return;
  }

  const outcome = nextInteger(random, 10);

  if (outcome < 6) {
    settleLoadedDoc(sequence, token, note);
  } else if (outcome < 8) {
    settleAbsent(sequence, token, note);
  } else {
    settleBlocked(sequence, token, note);
  }

  sequence.token = null;
  takeLoadedAsDisk(sequence);
}

function cancelStep(sequence: Sequence, note: string) {
  const { store, coverage } = sequence;
  const state = store.getState();

  if (state.contracts.kind !== 'loading') {
    return;
  }

  state.cancelContractsLoad();
  coverage.cancelled += 1;
  sequence.staleToken = sequence.token;
  sequence.token = null;
  expect(store.getState().contracts.kind, note).toBe('unloaded');
}

// a result of a load that is not the current one
function lateSettleStep(sequence: Sequence, note: string) {
  const { staleToken, store, diskDoc, coverage } = sequence;

  if (staleToken === null) {
    return;
  }

  const phase = store.getState().contracts;

  store.getState().settleContractsLoad(staleToken, { kind: 'doc', doc: structuredClone(diskDoc) });
  expect(store.getState().contracts, `${note}: a late result is skipped`).toBe(phase);
  coverage.lateSettle += 1;
}

function releaseStep(sequence: Sequence, note: string) {
  const { store, coverage, reachable, diskText } = sequence;
  const state = store.getState();
  const phase = state.contracts;
  const isReleased = state.releaseContracts();
  const now = store.getState();
  const current = contractsTextOf(sequence);
  const isNeeded =
    phase.kind === 'ready' &&
    (reachable.some((sent) => sent.contracts !== current) || current !== diskText);

  expect(
    isReleased,
    `${note}: released exactly when no state of the history needs the document`,
  ).toBe(!isNeeded);

  if (!isReleased) {
    coverage.releaseFalse += 1;
    expect(now.contracts, `${note}: the document stays`).toBe(phase);

    return;
  }

  coverage.releaseTrue += 1;

  if (sequence.hasBeenEdited) {
    coverage.releaseTrueAfterContractEdit += 1;
  }

  expect(now.contracts.kind, note).toBe(phase.kind === 'ready' ? 'unloaded' : phase.kind);
}

function saveStep(sequence: Sequence) {
  const state = sequence.store.getState();
  const part = pick(sequence.random, ['schema', 'contracts'] as const);

  if (part !== 'contracts') {
    state.markSaved('schema');

    return;
  }

  const current = docOf(sequence);

  if (current !== null) {
    state.markSaved('contracts');
    sequence.diskDoc = structuredClone(current);
    sequence.diskText = serializeContracts(current);
  }
}

function replaceStep(sequence: Sequence, note: string) {
  const { store } = sequence;

  store.getState().replaceSchema(contractsSchema());
  sequence.token = null;
  sequence.staleToken = null;
  restartHistory(sequence);
  expect(store.getState().contracts.kind, note).toBe('unloaded');
}

// each step takes the rolls below its limit that the steps before it have not taken
const SEQUENCE_STEPS: [number, SequenceStep][] = [
  [32, contractStep],
  [48, schemaStep],
  [62, undoStep],
  [70, redoStep],
  [74, beginLoadStep],
  [82, settleStep],
  [86, cancelStep],
  [89, lateSettleStep],
  [96, releaseStep],
  [99, saveStep],
  [100, replaceStep],
];

// a part that says "saved" is what was written; the index of an edge is the length of its list
function checkDocument(sequence: Sequence, current: ContractsFile, note: string) {
  const state = sequence.store.getState();

  if (!state.hasUnsavedContracts) {
    expect(serializeContracts(current), `${note}: a false clean`).toBe(sequence.diskText);
  }

  for (const edge of state.schema.edges) {
    expect(contractCount(edge), `${note}: the index of ${edge.id}`).toBe(
      recordsOf(current, edge.id).length,
    );
  }
}

function checkInvariants(sequence: Sequence, note: string) {
  const state = sequence.store.getState();
  const expected = sequence.reachable[sequence.at]!;
  const current = docOf(sequence);

  expect(schemaText(state.schema), `${note}: the schema is the state of the history`).toBe(
    expected.schema,
  );
  expect(contractsTextOf(sequence), `${note}: the contracts`).toBe(expected.contracts);

  if (current !== null) {
    checkDocument(sequence, current, note);
  }

  expect(state.isDirty, note).toBe(state.hasUnsavedSchema || state.hasUnsavedContracts);
  expect(sequence.store.getState().canUndo, `${note}: canUndo`).toBe(sequence.at > 0);
  expect(sequence.store.getState().canRedo, `${note}: canRedo`).toBe(
    sequence.at < sequence.reachable.length - 1,
  );
}

function runSequence(seed: number, coverage: Coverage) {
  const random = seededRandom(seed);
  let counter = 0;
  const clock = createClock();
  const sequence: Sequence = {
    random,
    id: () => `g${counter++}`,
    store: createEditorStore(contractsSchema(), { now: clock.now }),
    coverage,
    diskDoc: contractsDoc(),
    diskText: serializeContracts(contractsDoc()),
    token: null,
    staleToken: null,
    hasBeenEdited: false,
    reachable: [],
    at: 0,
  };

  restartHistory(sequence);

  // starts loaded half of the time
  if (chance(random, 0.5)) {
    const token = load(sequence);
    const doc = structuredClone(sequence.diskDoc);

    sequence.store.getState().settleContractsLoad(token, { kind: 'doc', doc });
    sequence.token = null;
  }

  for (let step = 0; step < STEPS; step += 1) {
    coverage.steps += 1;
    clock.advance(2 * MERGE_WINDOW_MS); // no merging: one command is one state of the model
    const roll = nextInteger(random, 100);
    const note = `seed ${seed}, step ${step}`;
    const [, takeStep] = SEQUENCE_STEPS.find(([limit]) => roll < limit)!;

    takeStep(sequence, note);
    checkInvariants(sequence, note);
  }

  coverage.sequences += 1;
}

describe('Р-14: random sequences of commands, undos, loads and releases', () => {
  const coverage: Coverage = {
    sequences: 0,
    steps: 0,
    contractSteps: 0,
    undoOfContractStep: 0,
    releaseTrue: 0,
    releaseFalse: 0,
    releaseTrueAfterContractEdit: 0,
    reloaded: 0,
    cancelled: 0,
    lateSettle: 0,
    refused: 0,
    missing: 0,
  };

  it(`${SEQUENCES} sequences: no undo fails or loses an edit, the document is released only when nothing needs it`, () => {
    for (let seed = 1; seed <= SEQUENCES; seed += 1) {
      runSequence(seed, coverage);
    }

    expect(coverage.sequences).toBe(SEQUENCES);
  }, 60_000); // a guard against a hang on a slow runner, not a measure of speed

  it('the sequences met the cases the property is about (a zero would speak about the run, not the code)', () => {
    expect(coverage.contractSteps).toBeGreaterThan(1000);
    expect(coverage.undoOfContractStep).toBeGreaterThan(300);
    expect(coverage.releaseTrue).toBeGreaterThan(100);
    expect(coverage.releaseFalse).toBeGreaterThan(100);
    expect(coverage.releaseTrueAfterContractEdit).toBeGreaterThan(5);
    expect(coverage.reloaded).toBeGreaterThan(100);
    expect(coverage.cancelled).toBeGreaterThan(30);
    expect(coverage.lateSettle).toBeGreaterThan(30);
    expect(coverage.refused).toBeGreaterThan(50);
    expect(coverage.missing).toBeGreaterThan(5);
  });
});

describe('С-11: any command of the schema leaves the contracts the same object', () => {
  it('300 random sequences of schema commands, undos and redos', () => {
    let checked = 0;

    for (let seed = 1; seed <= 300; seed += 1) {
      const random = seededRandom(seed * 7919);
      let counter = 0;
      const id = () => `s${counter++}`;
      const { store, clock } = readyStore();
      const phase = store.getState().contracts;
      const doc = readyDoc(store);

      for (let step = 0; step < 25; step += 1) {
        clock.advance(2 * MERGE_WINDOW_MS);
        const state = store.getState();
        const op = nextInteger(random, 10);

        if (op < 6) {
          state.dispatch(randomSchemaCommand(random, state.schema, id));
        } else if (op < 8) {
          state.undo();
        } else {
          state.redo();
        }

        const where = `seed ${seed}, step ${step}`;

        expect(store.getState().contracts, where).toBe(phase);
        expect(readyDoc(store), where).toBe(doc);
        expect(store.getState().hasUnsavedContracts, where).toBe(false);
        checked += 1;
      }
    }

    expect(checked).toBe(7500);
  });

  it('the same holds with the document not loaded, and the edge that came back by an undo has its index', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const random = seededRandom(seed * 104729);
      let counter = 0;
      const id = () => `u${counter++}`;
      const store = createEditorStore(contractsSchema(), { now: createClock().now });
      const before = contractsSchema();

      for (let step = 0; step < 20; step += 1) {
        const state = store.getState();
        const op = nextInteger(random, 10);

        if (op < 6) {
          state.dispatch(randomSchemaCommand(random, state.schema, id));
        } else if (op < 8) {
          state.undo();
        } else {
          state.redo();
        }

        expect(store.getState().contracts, `seed ${seed}, step ${step}`).toEqual({
          kind: 'unloaded',
        });
      }

      while (store.getState().canUndo) {
        store.getState().undo();
      }

      expect(serializeSchema(store.getState().schema), `seed ${seed}`).toBe(
        serializeSchema(before),
      );
    }
  });

  it('a mutation that does not hold: a contract command is not a schema command (the property sees a change)', () => {
    const { store } = readyStore();
    const doc = readyDoc(store);

    store.getState().dispatch({
      type: 'setContractValue',
      edgeId: 'web',
      contractId: 'h1',
      path: ['title'],
      value: 'X',
    });
    expect(readyDoc(store)).not.toBe(doc);
  });
});
