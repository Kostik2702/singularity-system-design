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

function pick<Item>(random: Random, xs: readonly Item[]): Item {
  return xs[nextInteger(random, xs.length)]!;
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

function randomContractCommand(
  random: Random,
  schema: SchemaFile,
  doc: ContractsFile,
  id: () => string,
) {
  const edgeIds = schema.edges.map((schemaEdge) => schemaEdge.id);
  const edgeId = pick(random, edgeIds);
  const edge = schema.edges.find((schemaEdge) => schemaEdge.id === edgeId)!;
  const existing = edgeIds.flatMap((existingEdgeId) =>
    recordsOf(doc, existingEdgeId).map((contract) => ({
      edgeId: existingEdgeId,
      contractId: String(contract['id']),
    })),
  );
  const target = existing.length === 0 ? null : pick(random, existing);
  const NAMES = ['Created', 'Paid', ''];
  const newContract = () =>
    edge.type === 'http'
      ? http(id(), { title: pick(random, ['List', 'Get', 'Put']) })
      : messageContract({
          id: id(),
          name: pick(random, NAMES),
          direction: pick(random, ['forward', 'backward']),
          extra: {
            channel: pick(random, ['orders', 'audit']),
            title: 'T',
            payload: [createField(id())],
          },
        });
  const kind = nextInteger(random, 11);

  if (target === null || kind === 0) {
    return { type: 'addContract', edgeId, contract: newContract() } satisfies EditorCommand;
  }

  const { edgeId: targetEdgeId, contractId: targetContractId } = target;
  const payload = (recordsOf(doc, targetEdgeId).find(
    (contract) => contract['id'] === targetContractId,
  )?.['payload'] ?? []) as Records;

  switch (kind) {
    case 1:
    case 2:
    case 3:
      return {
        type: 'setContractValue',
        edgeId: targetEdgeId,
        contractId: targetContractId,
        path: [pick(random, ['title', 'description', 'name', 'channel'])],
        value: pick(random, ['', 'x', 'y', 'Created', 'Paid', 'orders']),
      } satisfies EditorCommand;
    case 4:
      return {
        type: 'removeContract',
        edgeId: targetEdgeId,
        contractId: targetContractId,
      } satisfies EditorCommand;
    case 5:
      return {
        type: 'duplicateContract',
        edgeId: targetEdgeId,
        contractId: targetContractId,
        newId: id(),
        titleSuffix: '(copy)',
        queueNameSuffix: 'Copy',
      } satisfies EditorCommand;
    case 6:
      return {
        type: 'moveContract',
        edgeId: targetEdgeId,
        contractId: targetContractId,
        to: nextInteger(random, recordsOf(doc, targetEdgeId).length + 1),
      } satisfies EditorCommand;
    case 7:
      return {
        type: 'addContractPart',
        edgeId: targetEdgeId,
        contractId: targetContractId,
        path: ['payload'],
        part: createField(id()),
      } satisfies EditorCommand;
    case 8: {
      const part = payload.length === 0 ? null : pick(random, payload);

      return {
        type: 'removeContractPart',
        edgeId: targetEdgeId,
        contractId: targetContractId,
        path: ['payload'],
        partId: part === null ? 'none' : String(part['id']),
      } satisfies EditorCommand;
    }

    case 9: {
      const part = payload.length === 0 ? null : pick(random, payload);

      return {
        type: 'moveContractPart',
        edgeId: targetEdgeId,
        contractId: targetContractId,
        path: ['payload'],
        partId: part === null ? 'none' : String(part['id']),
        to: nextInteger(random, payload.length + 1),
      } satisfies EditorCommand;
    }

    default:
      return chance(random, 0.5)
        ? ({
            type: 'joinQueueMessage',
            edgeId: targetEdgeId,
            contractId: targetContractId,
          } satisfies EditorCommand)
        : ({
            type: 'attachQueueMessage',
            edgeId: pick(random, edgeIds),
            newId: id(),
            source: target,
            role: pick(random, ['publishes', 'reads'] as const),
          } satisfies EditorCommand);
  }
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
      return schema.edges.length === 0
        ? { type: 'renameSchema', name: `N${id()}` }
        : {
            type: 'removeEdges',
            ids: [
              pick(
                random,
                schema.edges.map((schemaEdge) => schemaEdge.id),
              ),
            ],
          };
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

describe('Р-14: random sequences of commands, undos, loads and releases', () => {
  const coverage = {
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
      runSequence(seed);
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

  function runSequence(seed: number) {
    const random = seededRandom(seed);
    const where = (step: number) => `seed ${seed}, step ${step}`;
    let counter = 0;
    const id = () => `g${counter++}`;
    const clock = createClock();

    const store = createEditorStore(contractsSchema(), { now: clock.now });
    let diskDoc: ContractsFile = contractsDoc();
    let diskText = serializeContracts(diskDoc);
    let token: number | null = null;
    let staleToken: number | null = null;
    let everEdited = false;

    const doc = (): ContractsFile | null => {
      const { contracts } = store.getState();

      return contracts.kind === 'ready' ? contracts.doc : null;
    };

    const contractsText = () => {
      const current = doc();

      return current === null ? diskText : serializeContracts(current);
    };

    // The model of the history: every state a reader of the history can reach, and where we stand
    const reachable: { schema: string; contracts: string }[] = [];
    let at = 0;
    const record = () => {
      reachable.length = at + 1;
      reachable.push({ schema: schemaText(store.getState().schema), contracts: contractsText() });
      at += 1;
    };

    reachable.push({ schema: schemaText(store.getState().schema), contracts: diskText });

    const load = () => {
      const state = store.getState();

      token = state.beginContractsLoad();
    };

    // starts loaded half of the time
    if (chance(random, 0.5)) {
      load();
      store.getState().settleContractsLoad(token!, { kind: 'doc', doc: structuredClone(diskDoc) });
      token = null;
    }

    for (let step = 0; step < STEPS; step += 1) {
      coverage.steps += 1;
      clock.advance(2 * MERGE_WINDOW_MS); // no merging: one command is one state of the model
      const state = store.getState();
      const op = nextInteger(random, 100);
      const note = where(step);

      if (op < 32) {
        const current = doc();

        if (current === null) {
          const result = state.dispatch({
            type: 'addContract',
            edgeId: 'web',
            contract: http('z'),
          });

          expect(result.ok, note).toBe(false);
          coverage.refused += 1;
        } else {
          const before = [schemaText(state.schema), serializeContracts(current)];
          const command = randomContractCommand(random, state.schema, current, id);
          const result = state.dispatch(command);
          const now = store.getState();
          const after = [schemaText(now.schema), contractsText()];

          if (!result.ok) {
            expect(after, `${note}: a refused command changes nothing`).toEqual(before);
          } else if (after[0] !== before[0] || after[1] !== before[1]) {
            record();
            coverage.contractSteps += 1;
            everEdited = true;
          }
        }
      } else if (op < 48) {
        const before = [schemaText(state.schema), contractsText()];
        const result = state.dispatch(randomSchemaCommand(random, state.schema, id));
        const now = store.getState();
        const after = [schemaText(now.schema), contractsText()];

        if (!result.ok) {
          expect(after, note).toEqual(before);
        } else if (after[0] !== before[0]) {
          record();
        }

        expect(after[1], `${note}: a schema command leaves the contracts`).toBe(before[1]);
      } else if (op < 62) {
        if (at > 0 && reachable[at - 1]!.contracts !== reachable[at]!.contracts) {
          coverage.undoOfContractStep += 1;
        }

        state.undo();

        if (at > 0) {
          at -= 1;
        }
      } else if (op < 70) {
        state.redo();

        if (at < reachable.length - 1) {
          at += 1;
        }
      } else if (op < 74) {
        if (state.contracts.kind === 'unloaded' || state.contracts.kind === 'blocked') {
          if (chance(random, 0.3) && token !== null) {
            staleToken = token;
          }

          load();
        } else {
          state.beginContractsLoad();
        }
      } else if (op < 82) {
        if (token !== null && state.contracts.kind === 'loading') {
          const outcome = nextInteger(random, 10);
          const hasIndex = state.schema.edges.some((schemaEdge) => contractCount(schemaEdge) > 0);

          if (outcome < 6) {
            store
              .getState()
              .settleContractsLoad(token, { kind: 'doc', doc: structuredClone(diskDoc) });
            coverage.reloaded += 1;
            expect(contractsText(), `${note}: the load gives the disk`).toBe(diskText);
          } else if (outcome < 8) {
            store.getState().settleContractsLoad(token, { kind: 'absent', path: 'c.json' });

            if (store.getState().contracts.kind === 'blocked') {
              coverage.missing += 1;
            }

            expect(store.getState().contracts.kind === 'blocked', note).toBe(hasIndex);

            if (!hasIndex) {
              expect(doc(), note).not.toBeNull();
            }
          } else {
            store.getState().settleContractsLoad(token, {
              kind: 'blocked',
              block: { code: 'corrupt', path: 'p' },
            });
            expect(store.getState().contracts.kind, note).toBe('blocked');
          }

          token = null;
          const loaded = doc();

          if (loaded !== null && serializeContracts(loaded) !== diskText) {
            // an absent file with no index: the memory has the empty document, and so does the model
            diskDoc = structuredClone(loaded);
            diskText = serializeContracts(loaded);

            for (const state of reachable) {
              state.contracts = diskText;
            }
          }
        }
      } else if (op < 86) {
        if (state.contracts.kind === 'loading') {
          state.cancelContractsLoad();
          coverage.cancelled += 1;
          staleToken = token;
          token = null;
          expect(store.getState().contracts.kind, note).toBe('unloaded');
        }
      } else if (op < 89) {
        // a result of a load that is not the current one
        if (staleToken !== null) {
          const phase = store.getState().contracts;

          store
            .getState()
            .settleContractsLoad(staleToken, { kind: 'doc', doc: structuredClone(diskDoc) });
          expect(store.getState().contracts, `${note}: a late result is skipped`).toBe(phase);
          coverage.lateSettle += 1;
        }
      } else if (op < 96) {
        const phase = state.contracts;
        const released = state.releaseContracts();
        const now = store.getState();
        const current = contractsText();
        const needed =
          phase.kind === 'ready' &&
          (reachable.some((sent) => sent.contracts !== current) || current !== diskText);

        expect(
          released,
          `${note}: released exactly when no state of the history needs the document`,
        ).toBe(!needed);

        if (released) {
          coverage.releaseTrue += 1;

          if (everEdited) {
            coverage.releaseTrueAfterContractEdit += 1;
          }

          expect(now.contracts.kind, note).toBe(phase.kind === 'ready' ? 'unloaded' : phase.kind);
        } else {
          coverage.releaseFalse += 1;
          expect(now.contracts, `${note}: the document stays`).toBe(phase);
        }
      } else if (op < 99) {
        const part = pick(random, ['schema', 'contracts'] as const);

        if (part === 'contracts') {
          const current = doc();

          if (current !== null) {
            state.markSaved('contracts');
            diskDoc = structuredClone(current);
            diskText = serializeContracts(current);
          }
        } else {
          state.markSaved('schema');
        }
      } else {
        store.getState().replaceSchema(contractsSchema());
        token = null;
        staleToken = null;
        at = 0;
        reachable.length = 0;
        reachable.push({ schema: schemaText(store.getState().schema), contracts: diskText });
        expect(store.getState().contracts.kind, note).toBe('unloaded');
      }

      checkInvariants(store, note, reachable[at]!, diskText, doc());
      expect(store.getState().canUndo, `${note}: canUndo`).toBe(at > 0);
      expect(store.getState().canRedo, `${note}: canRedo`).toBe(at < reachable.length - 1);
    }

    coverage.sequences += 1;
  }

  function checkInvariants(
    store: EditorStore,
    note: string,
    expected: { schema: string; contracts: string },
    diskText: string,
    current: ContractsFile | null,
  ) {
    const state = store.getState();

    expect(schemaText(state.schema), `${note}: the schema is the state of the history`).toBe(
      expected.schema,
    );
    expect(
      current === null ? diskText : serializeContracts(current),
      `${note}: the contracts`,
    ).toBe(expected.contracts);

    if (current !== null) {
      // Р-15: a part that says "saved" is what was written
      if (!state.hasUnsavedContracts) {
        expect(serializeContracts(current), `${note}: a false clean`).toBe(diskText);
      }

      // the index of an edge in the schema is the length of its list
      for (const edge of state.schema.edges) {
        expect(contractCount(edge), `${note}: the index of ${edge.id}`).toBe(
          recordsOf(current, edge.id).length,
        );
      }
    }

    expect(state.isDirty, note).toBe(state.hasUnsavedSchema || state.hasUnsavedContracts);
  }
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
