import { vi } from 'vitest';
import type { DocPart } from '@/common/types/editor/doc-part';
import type { PersistableState, PersistableStore } from '@/common/types/editor/persistable-store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { emptyContractsFile } from '@/model/contracts';
import { blankSchema } from '@/model/fixtures';
import { createPersistence } from '@/editor/persistence/persistence';

/**
 * A store with two parts and nothing of the editor core: the test says what moved. A part is saved
 * by `markSaved(part)`, as the core store will do it; edits bump the revision of the part, a
 * "sweep" (an index reconciliation, an orphan clean-up) replaces the reference and keeps the revision.
 */
export function partsStore(phase: PersistableState['contracts']['kind'] = 'ready') {
  const first = blankSchema({ name: 'v0' });
  const firstDoc = emptyContractsFile('s');
  let state: PersistableState = {
    schema: first,
    contracts: phase === 'ready' ? { kind: 'ready', doc: firstDoc } : { kind: phase },
    hasUnsavedSchema: false,
    hasUnsavedContracts: false,
    schemaEpoch: 0,
    schemaRevision: 0,
    contractsRevision: 0,
    hasUnsavedLink: false,
    hasHalfSavedLink: false,
    markSaved: (part) => {
      if (part === 'schema') {
        set({ hasUnsavedSchema: false });
      } else {
        set({ hasUnsavedContracts: false });
      }

      marked.push(part);
    },
  };
  const marked: DocPart[] = [];
  const listeners = new Set<(state: PersistableState, previous: PersistableState) => void>();
  const set = (patch: Partial<PersistableState>) => {
    const previous = state;

    state = { ...state, ...patch };

    for (const listener of [...listeners]) {
      listener(state, previous);
    }
  };

  const store: PersistableStore = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
  const createDoc = (): ContractsFile => {
    if (state.contracts.kind !== 'ready') {
      throw new Error('not ready');
    }

    return state.contracts.doc;
  };

  return {
    store,
    marked,
    set,
    get: () => state,
    editSchema: (name = `v${state.schemaRevision + 1}`) =>
      set({
        schema: { ...state.schema, name },
        hasUnsavedSchema: true,
        schemaRevision: state.schemaRevision + 1,
      }),
    sweepSchema: () => set({ schema: { ...state.schema } }),
    editContracts: () =>
      set({
        contracts: { kind: 'ready', doc: { ...createDoc() } },
        hasUnsavedContracts: true,
        contractsRevision: state.contractsRevision + 1,
      }),
    sweepContracts: () => set({ contracts: { kind: 'ready', doc: { ...createDoc() } } }),
    setPhase: (kind: 'unloaded' | 'loading' | 'blocked') => set({ contracts: { kind } }),
  };
}

interface Call {
  part: DocPart;
  arg: SchemaFile | ContractsFile;
  resolve(): void;
  reject(error: unknown): void;
}

const done = new WeakSet<Call>();

export function saves() {
  const calls: Call[] = [];
  const log: DocPart[] = [];
  let active = 0;
  let maxActive = 0;
  const make = <DocumentFile extends SchemaFile | ContractsFile>(part: DocPart) =>
    vi.fn(
      (arg: DocumentFile) =>
        new Promise<void>((resolve, reject) => {
          log.push(part);
          active += 1;
          maxActive = Math.max(maxActive, active);

          calls.push({
            part,
            arg,
            resolve: () => {
              active -= 1;
              resolve();
            },
            reject: (error) => {
              active -= 1;
              reject(error);
            },
          });
        }),
    );

  return {
    saveSchema: make<SchemaFile>('schema'),
    saveContracts: make<ContractsFile>('contracts'),
    calls,
    log,
    maxActive: () => maxActive,
    next: () => calls.find((loggedCall) => !done.has(loggedCall))!,
    finish: (call?: Call) => {
      const target = call ?? calls.find((loggedCall) => !done.has(loggedCall))!;

      done.add(target);
      target.resolve();
    },
    fail: (message: string | Error, call?: Call) => {
      const target = call ?? calls.find((loggedCall) => !done.has(loggedCall))!;

      done.add(target);
      target.reject(typeof message === 'string' ? new Error(message) : message);
    },
  };
}

interface SetupOptions {
  isAutosaveOn?: boolean;
  phase?: PersistableState['contracts']['kind'];
}

export function setup({ isAutosaveOn: autosave = true, phase = 'ready' }: SetupOptions = {}) {
  const store = partsStore(phase);
  const mocks = saves();
  const flag = { autosave };
  const persistence = createPersistence({
    store: store.store,
    saveSchema: mocks.saveSchema,
    saveContracts: mocks.saveContracts,
    isAutosaveOn: () => flag.autosave,
  });

  return { ...store, mocks, flag, persistence };
}
