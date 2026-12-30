// SSD-511 (moved by SSD-473 CT-T3) tester: Р-14 / С-11 property with an own generator and an own model of the history (snapshots + stamps,
// 3.5). The model applies the CT-05 model operations directly (accepted code), not the store.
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
    const sequence = (seed: number) => {
      const random = seededRandom(seed);
      const pick = <Item>(xs: readonly Item[]): Item => xs[Math.floor(random() * xs.length)]!;
      let time = 1_000_000;
      const store = createEditorStore(initialSchema(), { now: () => time });
      // ---- model
      let modelSchema = initialSchema();
      let phase: 'unloaded' | 'loading' | 'ready' | 'blocked' = 'unloaded';
      let modelDocument: ContractsFile | null = null;
      let disk: ContractsFile = initialDoc();

      (disk.edges as Record<string, unknown[]>).ghost = [http('g')];
      let token = 0;
      const oldTokens: number[] = [];
      const known = new Set(modelSchema.edges.map((edge) => edge.id));
      const undoStack: ModelEntry[] = [];
      let redoStack: ModelEntry[] = [];
      let stampNumber = 0;
      const current: Record<Part, number> = { schema: 0, contracts: 0 };
      const saved: Record<Part, number> = { schema: 0, contracts: 0 };
      let mergeTarget: ModelEntry | null = null;
      const touches = (entry: ModelEntry, part: Part) => entry.stampAfter[part] !== undefined;
      const learn = (schema: SchemaFile) => schema.edges.forEach((edge) => known.add(edge.id));
      let edgeN = 0;
      const trace: string[] = [];
      const forced: string[] = random() < 0.7 ? ['begin', 'settle'] : [];
      let lastSet: ContractCommand | null = null;

      const record = (
        after: { schema: SchemaFile; doc: ContractsFile | null },
        parts: Part[],
        key: string | null,
      ) => {
        const stampOf: Partial<Record<Part, number>> = {};

        for (const part of parts) {
          stampOf[part] = ++stampNumber;
        }

        const target = mergeTarget;

        if (target && key !== null && target.key === key && time - target.time <= MERGE_WINDOW_MS) {
          stats.merged += 1;

          for (const part of parts) {
            if (target.stampBefore[part] === undefined) {
              target.stampBefore[part] = current[part];
            }

            target.stampAfter[part] = stampOf[part];
          }

          target.after = after;
          target.time = time;
        } else {
          redoStack = [];
          const before: Partial<Record<Part, number>> = {};

          for (const part of parts) {
            before[part] = current[part];
          }

          const entry: ModelEntry = {
            before: { schema: modelSchema, doc: modelDocument },
            after,
            stampBefore: before,
            stampAfter: stampOf,
            key,
            time,
          };

          undoStack.push(entry);
          mergeTarget = entry;
        }

        for (const part of parts) {
          current[part] = stampOf[part]!;
        }

        modelSchema = after.schema;
        modelDocument = after.doc;
        learn(modelSchema);
      };

      // undo/redo in the model replay snapshots of the parts the entry touches (the index of the schema
      // is outside the comparison: reconciliation moves it outside the history)
      const walk = (entry: ModelEntry, side: 'before' | 'after') => {
        if (touches(entry, 'schema')) {
          modelSchema = entry[side].schema;
        }

        if (touches(entry, 'contracts')) {
          modelDocument = entry[side].doc;
        }

        for (const part of ['schema', 'contracts'] as Part[]) {
          const value = side === 'before' ? entry.stampBefore[part] : entry.stampAfter[part];

          if (value !== undefined) {
            current[part] = value;
          }
        }

        learn(modelSchema);
      };

      const needsDoc = () =>
        [...undoStack, ...redoStack].some((entry) => touches(entry, 'contracts')) ||
        current.contracts !== saved.contracts;

      for (let i = 0; i < OPS; i += 1) {
        time += pick([0, 10, 300, MERGE_WINDOW_MS, MERGE_WINDOW_MS + 1, 5000]);
        const forcedKind = forced.shift();
        const kind =
          forcedKind ??
          pick([
            'c',
            'c',
            'c',
            'c',
            's',
            's',
            'undo',
            'undo',
            'redo',
            'begin',
            'cancel',
            'settle',
            'settle',
            'release',
            'save',
          ]);

        trace.push(kind);
        const editorState = store.getState();
        let releaseResult: boolean;

        if (kind === 'c') {
          const edges = modelDocument ? Object.keys(modelDocument.edges) : ['web'];
          const edgeId = pick([...edges, 'web', 'out']);
          const ids = modelDocument
            ? (modelDocument.edges[edgeId] ?? []).map((contract) => (contract as { id: string }).id)
            : [];
          const cid = ids.length ? pick([...ids, 'zz']) : 'zz';
          const index = ++edgeN;
          let command: ContractCommand = pick<ContractCommand>([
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

          if (lastSet !== null && random() < 0.35) {
            command = { ...lastSet, value: `t${index}` } as ContractCommand;
          }

          if (command.type === 'setContractValue') {
            lastSet = command;
          }

          trace.push(JSON.stringify(command));
          let expectedError: string | null = null;
          let next: ContractsFile | null = null;

          if (phase !== 'ready') {
            expectedError = 'contracts_unavailable';
          } else {
            try {
              next = modelContract(modelDocument!, modelSchema, command);
            } catch (error) {
              if (!(error instanceof ModelError)) {
                throw error;
              }

              expectedError = error.code;
            }
          }

          const result = editorState.dispatch(command);

          if (expectedError !== null) {
            stats.rejected += 1;
            expect(result.ok, trace.join(' ')).toBe(false);
            expect(!result.ok && result.error.code).toBe(expectedError);
          } else {
            expect(result.ok, trace.join(' ')).toBe(true);

            if (next !== modelDocument) {
              const nextSchema = reconcile(modelSchema, next!);
              const parts: Part[] = ['contracts'];

              if (JSON.stringify(nextSchema.edges) !== JSON.stringify(modelSchema.edges)) {
                parts.push('schema');
              }

              const key =
                command.type === 'setContractValue'
                  ? JSON.stringify([command.edgeId, command.contractId, command.path])
                  : null;

              record({ schema: nextSchema, doc: next }, parts, key);
            }
          }
        } else if (kind === 's') {
          const edges = modelSchema.edges.map((edge) => edge.id);
          const index = ++edgeN;
          const command: SchemaCommand = pick<SchemaCommand>([
            { type: 'renameSchema', name: pick(['A', 'B', 'Overview']) },
            { type: 'removeEdges', ids: edges.length ? [pick(edges)] : [] },
            {
              type: 'addEdge',
              args: { id: `x${index}`, type: 'http', from: 'order', to: 'billing' },
            },
            { type: 'moveNodes', moves: [{ id: 'pay', x: index, y: index }] },
          ]);

          trace.push(JSON.stringify(command));
          const next = produce(modelSchema, (editedDraft) => applyCommand(editedDraft, command));
          const result = editorState.dispatch(command);

          expect(result.ok).toBe(true);

          if (next !== modelSchema) {
            record(
              { schema: next, doc: modelDocument },
              ['schema'],
              command.type === 'renameSchema' ? 'rename' : null,
            );
          }
        } else if (kind === 'undo') {
          const entry = undoStack.pop();

          expect(() => editorState.undo()).not.toThrow();

          if (entry) {
            if (touches(entry, 'contracts')) {
              stats.undoneContracts += 1;
              // the invariant of Р-14: an undoable contract step implies a held document
              expect(phase, trace.join(' ')).toBe('ready');
            }

            redoStack.push(entry);
            walk(entry, 'before');
          }

          mergeTarget = null;
        } else if (kind === 'redo') {
          const entry = redoStack.pop();

          expect(() => editorState.redo()).not.toThrow();

          if (entry) {
            if (touches(entry, 'contracts')) {
              expect(phase).toBe('ready');
            }

            undoStack.push(entry);
            walk(entry, 'after');
          }
        } else if (kind === 'begin') {
          const got = editorState.beginContractsLoad();

          if (phase === 'unloaded' || phase === 'blocked') {
            token += 1;
            phase = 'loading';
          }

          expect(got).toBe(token);
          oldTokens.push(token);
        } else if (kind === 'cancel') {
          editorState.cancelContractsLoad();

          if (phase === 'loading') {
            token += 1;
            phase = 'unloaded';
          }
        } else if (kind === 'settle') {
          const styleToken = forcedKind
            ? token
            : pick([token, token, token - 1, oldTokens.length ? pick(oldTokens) : 0]);
          const resourceKind = forcedKind
            ? ('doc' as const)
            : pick(['doc', 'doc', 'doc', 'absent', 'blocked'] as const);
          const block: ContractsBlock = { code: 'io', path: 'p' };

          const settled = () => {
            if (resourceKind === 'doc') {
              return { kind: 'doc' as const, doc: disk };
            }

            if (resourceKind === 'absent') {
              return { kind: 'absent' as const, path: 'p' };
            }

            return { kind: 'blocked' as const, block };
          };

          editorState.settleContractsLoad(styleToken, settled());

          if (phase === 'loading' && styleToken === token) {
            if (resourceKind === 'blocked') {
              phase = 'blocked';
            } else {
              const sum = modelSchema.edges.reduce(
                (total, edge) => total + (edge.contractCount ?? 0),
                0,
              );

              if (resourceKind === 'absent' && sum > 0) {
                phase = 'blocked';
              } else {
                phase = 'ready';
                stats.ready += 1;
                modelDocument =
                  resourceKind === 'doc'
                    ? {
                        ...disk,
                        edges: Object.fromEntries(
                          Object.entries(disk.edges).filter(([id]) => known.has(id)),
                        ),
                      }
                    : ({ formatVersion: 1, schemaId: modelSchema.id, edges: {} } as ContractsFile);
                modelSchema = reconcile(modelSchema, modelDocument);
              }
            }
          } else {
            stats.settleForeign += 1;
          }
        } else if (kind === 'release') {
          const expectTrue = phase !== 'ready' || !needsDoc();

          releaseResult = editorState.releaseContracts();
          stats.release += 1;

          if (!releaseResult) {
            stats.releaseFalse += 1;
          }

          expect(releaseResult, trace.join(' ')).toBe(expectTrue);

          if (phase === 'ready' && expectTrue) {
            modelSchema = reconcile(modelSchema, modelDocument!);
            phase = 'unloaded';
            modelDocument = null;
          }
        } else if (kind === 'save') {
          const part = pick<Part>(['schema', 'contracts']);

          editorState.markSaved(part);
          saved[part] = current[part];

          if (part === 'contracts' && phase === 'ready') {
            disk = modelDocument!;
          }

          if (mergeTarget && touches(mergeTarget, part)) {
            mergeTarget = null;
          }
        }

        // ---- compare the store with the model after every op
        const state = store.getState();
        const where = `seed ${seed} op ${i}: ${trace.join(' ')}`;

        expect(state.contracts.kind, where).toBe(phase);

        if (phase === 'ready') {
          const doc = (state.contracts as { doc: ContractsFile }).doc;

          expect(canon(doc), where).toBe(canon(modelDocument!));

          for (const edge of state.schema.edges) {
            expect(edge.contractCount ?? 0, `${where} index ${edge.id}`).toBe(
              (doc.edges[edge.id] ?? []).length,
            );
          }
        }

        expect(strip(state.schema), where).toEqual(strip(modelSchema));
        expect([state.canUndo, state.canRedo], where).toEqual([
          undoStack.length > 0,
          redoStack.length > 0,
        ]);
        expect([state.hasUnsavedSchema, state.hasUnsavedContracts], where).toEqual([
          current.schema !== saved.schema,
          current.contracts !== saved.contracts,
        ]);
      }

      // the end of a sequence: undo to the bottom never throws and every part comes back
      while (store.getState().canUndo) {
        const entry = undoStack.pop()!;

        expect(() => store.getState().undo()).not.toThrow();
        walk(entry, 'before');
      }

      expect(strip(store.getState().schema)).toEqual(strip(modelSchema));

      if (phase === 'ready') {
        expect(canon((store.getState().contracts as { doc: ContractsFile }).doc)).toBe(
          canon(modelDocument!),
        );
      }
    };

    for (let seed = 1; seed <= SEQUENCES; seed += 1) {
      try {
        runInNewContext('run()', { run: () => sequence(seed) }, { timeout: HANG_MS });
      } catch (error) {
        expect((error as { code?: string }).code, `seed ${seed} never ended`).not.toBe(
          'ERR_SCRIPT_EXECUTION_TIMEOUT',
        );

        throw error;
      }
    }

    // the population had the opportunity to show the risk (§2 control)
    expect(stats.releaseFalse).toBeGreaterThan(50);
    expect(stats.release - stats.releaseFalse).toBeGreaterThan(50);
    expect(stats.undoneContracts).toBeGreaterThan(100);
    expect(stats.merged).toBeGreaterThan(10);
    expect(stats.settleForeign).toBeGreaterThan(50);
  });
});
