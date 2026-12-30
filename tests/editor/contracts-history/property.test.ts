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

function rng(seed: number) {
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
interface MEntry {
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
      undoC: 0,
      settleForeign: 0,
      merged: 0,
      rejected: 0,
      ready: 0,
    };
    const sequence = (seed: number) => {
      const random = rng(seed);
      const pick = <Item>(xs: readonly Item[]): Item => xs[Math.floor(random() * xs.length)]!;
      let time = 1_000_000;
      const store = createEditorStore(initialSchema(), { now: () => time });
      // ---- model
      let mSchema = initialSchema();
      let phase: 'unloaded' | 'loading' | 'ready' | 'blocked' = 'unloaded';
      let mDoc: ContractsFile | null = null;
      let disk: ContractsFile = initialDoc();

      (disk.edges as Record<string, unknown[]>).ghost = [http('g')];
      let token = 0;
      const oldTokens: number[] = [];
      const known = new Set(mSchema.edges.map((edge) => edge.id));
      const undoS: MEntry[] = [];
      let redoS: MEntry[] = [];
      let stampN = 0;
      const cur: Record<Part, number> = { schema: 0, contracts: 0 };
      const saved: Record<Part, number> = { schema: 0, contracts: 0 };
      let mergeTarget: MEntry | null = null;
      const touches = (entry: MEntry, part: Part) => entry.stampAfter[part] !== undefined;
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
        const st: Partial<Record<Part, number>> = {};

        for (const part of parts) {
          st[part] = ++stampN;
        }

        const tgt = mergeTarget;

        if (tgt && key !== null && tgt.key === key && time - tgt.time <= MERGE_WINDOW_MS) {
          stats.merged += 1;

          for (const part of parts) {
            if (tgt.stampBefore[part] === undefined) {
              tgt.stampBefore[part] = cur[part];
            }

            tgt.stampAfter[part] = st[part];
          }

          tgt.after = after;
          tgt.time = time;
        } else {
          redoS = [];
          const before: Partial<Record<Part, number>> = {};

          for (const part of parts) {
            before[part] = cur[part];
          }

          const entry: MEntry = {
            before: { schema: mSchema, doc: mDoc },
            after,
            stampBefore: before,
            stampAfter: st,
            key,
            time,
          };

          undoS.push(entry);
          mergeTarget = entry;
        }

        for (const part of parts) {
          cur[part] = st[part]!;
        }

        mSchema = after.schema;
        mDoc = after.doc;
        learn(mSchema);
      };

      // undo/redo in the model replay snapshots of the parts the entry touches (the index of the schema
      // is outside the comparison: reconciliation moves it outside the history)
      const walk = (entry: MEntry, side: 'before' | 'after') => {
        if (touches(entry, 'schema')) {
          mSchema = entry[side].schema;
        }

        if (touches(entry, 'contracts')) {
          mDoc = entry[side].doc;
        }

        for (const part of ['schema', 'contracts'] as Part[]) {
          const value = side === 'before' ? entry.stampBefore[part] : entry.stampAfter[part];

          if (value !== undefined) {
            cur[part] = value;
          }
        }

        learn(mSchema);
      };

      const needsDoc = () =>
        [...undoS, ...redoS].some((entry) => touches(entry, 'contracts')) ||
        cur.contracts !== saved.contracts;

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
        const st = store.getState();
        let releaseResult: boolean;

        if (kind === 'c') {
          const edges = mDoc ? Object.keys(mDoc.edges) : ['web'];
          const edgeId = pick([...edges, 'web', 'out']);
          const ids = mDoc ? (mDoc.edges[edgeId] ?? []).map((x) => (x as { id: string }).id) : [];
          const cid = ids.length ? pick([...ids, 'zz']) : 'zz';
          const index = ++edgeN;
          let cmd: ContractCommand = pick<ContractCommand>([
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
            cmd = { ...lastSet, value: `t${index}` } as ContractCommand;
          }

          if (cmd.type === 'setContractValue') {
            lastSet = cmd;
          }

          trace.push(JSON.stringify(cmd));
          let expectedErr: string | null = null;
          let next: ContractsFile | null = null;

          if (phase !== 'ready') {
            expectedErr = 'contracts_unavailable';
          } else {
            try {
              next = modelContract(mDoc!, mSchema, cmd);
            } catch (err) {
              if (!(err instanceof ModelError)) {
                throw err;
              }

              expectedErr = err.code;
            }
          }

          const res = st.dispatch(cmd);

          if (expectedErr !== null) {
            stats.rejected += 1;
            expect(res.ok, trace.join(' ')).toBe(false);
            expect(!res.ok && res.error.code).toBe(expectedErr);
          } else {
            expect(res.ok, trace.join(' ')).toBe(true);

            if (next !== mDoc) {
              const nextSchema = reconcile(mSchema, next!);
              const parts: Part[] = ['contracts'];

              if (JSON.stringify(nextSchema.edges) !== JSON.stringify(mSchema.edges)) {
                parts.push('schema');
              }

              const key =
                cmd.type === 'setContractValue'
                  ? JSON.stringify([cmd.edgeId, cmd.contractId, cmd.path])
                  : null;

              record({ schema: nextSchema, doc: next }, parts, key);
            }
          }
        } else if (kind === 's') {
          const edges = mSchema.edges.map((edge) => edge.id);
          const index = ++edgeN;
          const cmd: SchemaCommand = pick<SchemaCommand>([
            { type: 'renameSchema', name: pick(['A', 'B', 'Overview']) },
            { type: 'removeEdges', ids: edges.length ? [pick(edges)] : [] },
            {
              type: 'addEdge',
              args: { id: `x${index}`, type: 'http', from: 'order', to: 'billing' },
            },
            { type: 'moveNodes', moves: [{ id: 'pay', x: index, y: index }] },
          ]);

          trace.push(JSON.stringify(cmd));
          const next = produce(mSchema, (editedDraft) => applyCommand(editedDraft, cmd));
          const res = st.dispatch(cmd);

          expect(res.ok).toBe(true);

          if (next !== mSchema) {
            record(
              { schema: next, doc: mDoc },
              ['schema'],
              cmd.type === 'renameSchema' ? 'rename' : null,
            );
          }
        } else if (kind === 'undo') {
          const entry = undoS.pop();

          expect(() => st.undo()).not.toThrow();

          if (entry) {
            if (touches(entry, 'contracts')) {
              stats.undoC += 1;
              // the invariant of Р-14: an undoable contract step implies a held document
              expect(phase, trace.join(' ')).toBe('ready');
            }

            redoS.push(entry);
            walk(entry, 'before');
          }

          mergeTarget = null;
        } else if (kind === 'redo') {
          const entry = redoS.pop();

          expect(() => st.redo()).not.toThrow();

          if (entry) {
            if (touches(entry, 'contracts')) {
              expect(phase).toBe('ready');
            }

            undoS.push(entry);
            walk(entry, 'after');
          }
        } else if (kind === 'begin') {
          const got = st.beginContractsLoad();

          if (phase === 'unloaded' || phase === 'blocked') {
            token += 1;
            phase = 'loading';
          }

          expect(got).toBe(token);
          oldTokens.push(token);
        } else if (kind === 'cancel') {
          st.cancelContractsLoad();

          if (phase === 'loading') {
            token += 1;
            phase = 'unloaded';
          }
        } else if (kind === 'settle') {
          const tk = forcedKind
            ? token
            : pick([token, token, token - 1, oldTokens.length ? pick(oldTokens) : 0]);
          const resKind = forcedKind
            ? ('doc' as const)
            : pick(['doc', 'doc', 'doc', 'absent', 'blocked'] as const);
          const block: ContractsBlock = { code: 'io', path: 'p' };

          const settled = () => {
            if (resKind === 'doc') {
              return { kind: 'doc' as const, doc: disk };
            }

            if (resKind === 'absent') {
              return { kind: 'absent' as const, path: 'p' };
            }

            return { kind: 'blocked' as const, block };
          };

          st.settleContractsLoad(tk, settled());

          if (phase === 'loading' && tk === token) {
            if (resKind === 'blocked') {
              phase = 'blocked';
            } else {
              const sum = mSchema.edges.reduce(
                (total, edge) => total + (edge.contractCount ?? 0),
                0,
              );

              if (resKind === 'absent' && sum > 0) {
                phase = 'blocked';
              } else {
                phase = 'ready';
                stats.ready += 1;
                mDoc =
                  resKind === 'doc'
                    ? {
                        ...disk,
                        edges: Object.fromEntries(
                          Object.entries(disk.edges).filter(([id]) => known.has(id)),
                        ),
                      }
                    : ({ formatVersion: 1, schemaId: mSchema.id, edges: {} } as ContractsFile);
                mSchema = reconcile(mSchema, mDoc);
              }
            }
          } else {
            stats.settleForeign += 1;
          }
        } else if (kind === 'release') {
          const expectTrue = phase !== 'ready' || !needsDoc();

          releaseResult = st.releaseContracts();
          stats.release += 1;

          if (!releaseResult) {
            stats.releaseFalse += 1;
          }

          expect(releaseResult, trace.join(' ')).toBe(expectTrue);

          if (phase === 'ready' && expectTrue) {
            mSchema = reconcile(mSchema, mDoc!);
            phase = 'unloaded';
            mDoc = null;
          }
        } else if (kind === 'save') {
          const part = pick<Part>(['schema', 'contracts']);

          st.markSaved(part);
          saved[part] = cur[part];

          if (part === 'contracts' && phase === 'ready') {
            disk = mDoc!;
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

          expect(canon(doc), where).toBe(canon(mDoc!));

          for (const edge of state.schema.edges) {
            expect(edge.contractCount ?? 0, `${where} index ${edge.id}`).toBe(
              (doc.edges[edge.id] ?? []).length,
            );
          }
        }

        expect(strip(state.schema), where).toEqual(strip(mSchema));
        expect([state.canUndo, state.canRedo], where).toEqual([undoS.length > 0, redoS.length > 0]);
        expect([state.hasUnsavedSchema, state.hasUnsavedContracts], where).toEqual([
          cur.schema !== saved.schema,
          cur.contracts !== saved.contracts,
        ]);
      }

      // the end of a sequence: undo to the bottom never throws and every part comes back
      while (store.getState().canUndo) {
        const entry = undoS.pop()!;

        expect(() => store.getState().undo()).not.toThrow();
        walk(entry, 'before');
      }

      expect(strip(store.getState().schema)).toEqual(strip(mSchema));

      if (phase === 'ready') {
        expect(canon((store.getState().contracts as { doc: ContractsFile }).doc)).toBe(
          canon(mDoc!),
        );
      }
    };

    for (let seed = 1; seed <= SEQUENCES; seed += 1) {
      try {
        runInNewContext('run()', { run: () => sequence(seed) }, { timeout: HANG_MS });
      } catch (err) {
        expect((err as { code?: string }).code, `seed ${seed} never ended`).not.toBe(
          'ERR_SCRIPT_EXECUTION_TIMEOUT',
        );

        throw err;
      }
    }

    // the population had the opportunity to show the risk (§2 control)
    expect(stats.releaseFalse).toBeGreaterThan(50);
    expect(stats.release - stats.releaseFalse).toBeGreaterThan(50);
    expect(stats.undoC).toBeGreaterThan(100);
    expect(stats.merged).toBeGreaterThan(10);
    expect(stats.settleForeign).toBeGreaterThan(50);
  });
});
