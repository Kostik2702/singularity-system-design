import {
  createEditorStore,
  createPersistence,
  type EditorStore,
  type Persistence,
} from '../../../editor';
import { dropNoteEdges, type SchemaFile } from '../../../model';
import type { StorageAdapter } from '../../../storage/adapter';
import {
  createSchema,
  deleteSchema,
  loadSchema,
  renameSchema,
  saveSchema,
  type Project,
  type ProjectError,
} from '../../../storage/projects';
import type { UnsavedWork } from '../../app-context';
import { ProjectOpError, type Notice } from './errors';
import { createProjectWriteQueue } from './project-write-queue';

/** One open schema: its own editor state (and so its own history) and its own saving. */
export interface Session {
  /** Changes with every opening, also of the same schema: keys the React subtree. */
  key: number;
  schemaId: string;
  store: EditorStore;
  persistence: Persistence;
}

/** What the screen draws; a new object whenever one of the fields changes. */
export interface ProjectSessionState {
  project: Project;
  /** The open schema; null while one is loading, when the project has none, or when opening failed. */
  session: Session | null;
  loading: boolean;
  /** A switch, creation, deletion or leaving is under way: the sheet must not be edited meanwhile. */
  busy: boolean;
  notice: Notice | null;
}

export interface ProjectSessionCommands {
  report(notice: Notice | null): void;
  select(id: string): void;
  create(name: string): void;
  rename(id: string, name: string): void;
  remove(id: string): void;
  /** Saves what is unsaved, then calls `onLeave`; stays and reports when saving fails. */
  leave(): void;
  /**
   * One stable object that always reads the CURRENT session; for the close guard of the window. It
   * outlives the screen: after `dispose` it still waits for the final write and reports its result.
   */
  unsavedWork: UnsavedWork & {
    /** The latest failure of create / rename / delete: a new object each time, null before the first. */
    operationError(): Error | null;
    /**
     * The window is going to close (the guard has decided): from now on no command changes the
     * document, so that nothing arrives after the last write and parts the document from the disk.
     * The guard calls it only when the window is decided to close, never on a cancel.
     */
    freeze(): void;
    /** Takes `freeze` back: the window did not close after all (SSD-326), so edits are taken again. */
    unfreeze(): void;
  };
}

export interface ProjectSession extends ProjectSessionCommands {
  getSnapshot(): ProjectSessionState;
  /** Calls `listener` after every change of the state. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Replaces `getAutosave` and `onLeave` (a screen passes new functions on a new render); read at the moment of use. */
  setCallbacks(callbacks: ProjectSessionCallbacks): void;
  /** Opens the first schema of the project, if it has one. */
  start(): void;
  /**
   * The screen goes away. The open session is closed without waiting: `close` detaches its timer and
   * store at once and, with autosave on, writes until the schema is clean (also what was edited while
   * an earlier write ran) or a write fails. It never rejects; the error stays in `lastError` of the
   * session, which `unsavedWork` still reads.
   */
  dispose(): void;
}

export interface ProjectSessionCallbacks {
  /** Read at the moment of every decision of the autosave. */
  getAutosave: () => boolean;
  onLeave: () => void;
}

export interface ProjectSessionOptions extends ProjectSessionCallbacks {
  storage: StorageAdapter;
  initial: Project;
}

/**
 * Holds the project and the open schema, without React. Every change of the project goes through one queue
 * (`project-write-queue.ts`), and select / create / rename / remove / leave run one at a time.
 */
export function createProjectSession(options: ProjectSessionOptions): ProjectSession {
  const { storage, initial } = options;
  let callbacks: ProjectSessionCallbacks = options;

  let state: ProjectSessionState = {
    project: initial,
    session: null,
    loading: initial.manifest.schemas.length > 0,
    busy: false,
    notice: null,
  };
  const listeners = new Set<() => void>();

  const setState = (patch: Partial<ProjectSessionState>) => {
    const keys = Object.keys(patch) as (keyof ProjectSessionState)[];
    if (keys.every((key) => patch[key] === state[key])) return;
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };

  const queue = createProjectWriteQueue({
    storage,
    initial,
    onProject: (project) => setState({ project }),
  });
  /** The running select / create / rename / remove / leave; settles also when it failed. */
  let operation: Promise<unknown> = Promise.resolve();
  let operationFailure: Error | null = null;
  let keyCounter = 0;

  const writeSchema = (schema: SchemaFile) =>
    queue
      .change(
        (current) => {
          // A rename goes around the editor state, so the name in `project.json` is the current one.
          const entry = current.manifest.schemas.find((e) => e.id === schema.id);
          const named = entry === undefined ? schema : { ...schema, name: entry.name };
          return saveSchema(storage, current, named);
        },
        (value) => value,
      )
      .then((result) => {
        if (!result.ok) throw new ProjectOpError(result.error);
      });

  /**
   * Set once the way out is decided (the window closes, or `leave` has saved and is about to hand over).
   * A late event of the screen that is still mounted (a bend drag, a key) must not change the document
   * after its last write. Moves that came BEFORE the decision stay (SSD-178).
   */
  let frozen = false;

  /** The one place where commands enter the document: every handle, the palette and the keys go through these three. */
  const freezable = (store: EditorStore) => {
    const { dispatch, undo, redo } = store.getState();
    store.setState({
      // `ok`: a refusal would put a notice on a screen that is going away
      dispatch: (command, options) => (frozen ? { ok: true } : dispatch(command, options)),
      undo: () => {
        if (!frozen) undo();
      },
      redo: () => {
        if (!frozen) redo();
      },
    });
    return store;
  };

  const makeSession = (schema: SchemaFile): Session => {
    const store = freezable(createEditorStore(schema));
    keyCounter += 1;
    return {
      key: keyCounter,
      schemaId: schema.id,
      store,
      persistence: createPersistence({
        store,
        save: writeSchema,
        getAutosave: () => callbacks.getAutosave(),
      }),
    };
  };

  const install = (next: Session | null) => {
    state.session?.persistence.dispose();
    setState({ session: next });
  };

  const open = async (id: string): Promise<boolean> => {
    const result = await loadSchema(storage, queue.project(), id);
    if (!result.ok) {
      const name = queue.project().manifest.schemas.find((e) => e.id === id)?.name ?? id;
      setState({ notice: { kind: 'load', name, error: result.error } });
      return false;
    }
    // An old file edited by hand may hold an edge at a note. The cleaned schema is the opened state, not
    // an edit: no history entry, no dirty flag; the file is rewritten by the next ordinary save.
    const { schema, removed } = dropNoteEdges(result.value);
    install(makeSession(schema));
    if (removed > 0) setState({ notice: { kind: 'noteEdgesDropped', count: removed } });
    return true;
  };

  /** A failed create / rename / delete: the notice for the screen, and the record for the close guard. */
  const failOperation = (kind: 'create' | 'rename' | 'delete', error: ProjectError) => {
    operationFailure = new ProjectOpError(error);
    setState({ notice: { kind, error } });
  };

  /** Writes the unsaved changes of the session; false (and a notice) when some are left. */
  const ensureSaved = async (current: Session | null): Promise<boolean> => {
    if (current === null) return true;
    if (await current.persistence.saveAll()) return true;
    setState({ notice: { kind: 'unsaved' } });
    return false;
  };

  const exclusive = async (task: () => Promise<void>) => {
    if (state.busy) return;
    setState({ busy: true, notice: null });
    const running = task();
    // The failure is reported by the task itself (a notice); the close of the window only waits.
    operation = running.catch(() => undefined);
    try {
      await running;
    } finally {
      setState({ busy: false });
    }
  };

  const unsavedWork: ProjectSessionCommands['unsavedWork'] = {
    hasUnsavedChanges: () => state.session?.persistence.hasUnsavedChanges() ?? false,
    lastError: () => state.session?.persistence.lastError ?? null,
    flush: async () => {
      // The window must not close in the middle of an operation: a rename is two writes, and the
      // schema file alone would bring the old name back. The operation first (it may still have to
      // queue its writes), then the queue, then the writes of the session that is current by now.
      await operation;
      await queue.idle();
      await state.session?.persistence.flush();
    },
    save: async () => {
      await state.session?.persistence.save();
    },
    operationError: () => operationFailure,
    freeze: () => {
      frozen = true;
    },
    unfreeze: () => {
      frozen = false;
    },
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setCallbacks: (next) => {
      callbacks = next;
    },
    start: () => {
      const first = queue.project().manifest.schemas[0];
      if (first === undefined) return;
      void open(first.id).then(() => setState({ loading: false }));
    },
    dispose: () => {
      const current = state.session;
      if (current === null) return;
      void current.persistence.close().then((result) => {
        if (!result.ok) console.error('The final save of the schema failed', result.error);
      });
    },
    report: (notice) => setState({ notice }),
    select: (id) =>
      void exclusive(async () => {
        const current = state.session;
        if (current?.schemaId === id) return;
        // flush comes first: after the switch the old schema is gone from the editor
        if (!(await ensureSaved(current))) return;
        await open(id);
      }),
    create: (name) =>
      void exclusive(async () => {
        if (!(await ensureSaved(state.session))) return;
        const result = await queue.change(
          (current) => createSchema(storage, current, name),
          (value) => value.project,
        );
        if (!result.ok) {
          failOperation('create', result.error);
          return;
        }
        install(makeSession(result.value.schema));
      }),
    rename: (id, name) =>
      void exclusive(async () => {
        const result = await queue.change(
          (current) => renameSchema(storage, current, id, name),
          (value) => value,
        );
        if (!result.ok) failOperation('rename', result.error);
      }),
    remove: (id) =>
      void exclusive(async () => {
        const before = queue.project().manifest.schemas;
        const index = before.findIndex((e) => e.id === id);
        const result = await queue.change(
          (current) => deleteSchema(storage, current, id),
          (value) => value,
        );
        if (!result.ok) {
          failOperation('delete', result.error);
          return;
        }
        if (state.session?.schemaId !== id) return;
        // the next schema, or the previous one when the deleted one was last
        const neighbour = before[index + 1] ?? before[index - 1];
        if (neighbour === undefined || !(await open(neighbour.id))) install(null);
      }),
    leave: () =>
      void exclusive(async () => {
        if (!(await ensureSaved(state.session))) return;
        // Saved: the way out is decided. A failed save returned above and left the screen editable.
        frozen = true;
        callbacks.onLeave();
      }),
    unsavedWork,
  };
}
