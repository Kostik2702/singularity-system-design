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

/** The three answers of the question asked before the open schema is left with changes that would be lost. */
export type LeaveAnswer = 'save' | 'discard' | 'cancel';

export interface LeaveQuestion {
  /** The current name of the open schema. */
  name: string;
  /** The error of the write that failed (autosave on); null when autosave is off. */
  error: Error | null;
}

/**
 * How create / rename / remove ended, for the caller that waits on it. `error` is null when the
 * operation did not run to the end without failing: it was refused (another one is running) or the
 * user answered "Cancel" to the question before leaving the open schema.
 */
export type OperationResult = { ok: true } | { ok: false; error: ProjectError | null };

/** What the screen draws; a new object whenever one of the fields changes. */
export interface ProjectSessionState {
  project: Project;
  /** The open schema; null while one is loading, when the project has none, or when opening failed. */
  session: Session | null;
  loading: boolean;
  /** A switch, creation, deletion or leaving is under way: the sheet must not be edited meanwhile. */
  busy: boolean;
  notice: Notice | null;
  /** Open while the user decides what happens to the unsaved changes of a schema about to be left. */
  leaveQuestion: LeaveQuestion | null;
}

export interface ProjectSessionCommands {
  report(notice: Notice | null): void;
  select(id: string): void;
  create(name: string): Promise<OperationResult>;
  rename(id: string, name: string): Promise<OperationResult>;
  remove(id: string): Promise<OperationResult>;
  /**
   * Leaves the project screen. Changes that would be lost (autosave off, or a write that failed) are
   * asked about first (`leaveQuestion`); otherwise it saves what is unsaved, then calls `onLeave`.
   * `select` and `create` ask the same way before they drop the open schema.
   */
  leave(): void;
  /** The answer to `leaveQuestion`; ignored while no question is open. */
  answerLeave(answer: LeaveAnswer): void;
  /**
   * One stable object that always reads the CURRENT session; for the close guard of the window. It
   * outlives the screen: after `dispose` it still waits for the final write and reports its result.
   */
  unsavedWork: UnsavedWork & {
    /** The latest failure of create / rename / delete: a new object each time, null before the first. */
    operationError(): Error | null;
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
    leaveQuestion: null,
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

  /**
   * Sessions whose changes the user gave up ("Don't save"). Nothing of them reaches the disk any more,
   * whoever asks: neither the autosave nor the final flush of `close` (it writes while autosave is on),
   * and the guard of the window no longer counts them as unsaved.
   */
  const discarded = new Set<number>();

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
    const key = keyCounter;
    return {
      key,
      schemaId: schema.id,
      store,
      persistence: createPersistence({
        store,
        save: writeSchema,
        getAutosave: () => !discarded.has(key) && callbacks.getAutosave(),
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

  /** A failed create / rename / delete: the notice for the screen, and the record for the close guard; the result for the caller. */
  const failOperation = (
    kind: 'create' | 'rename' | 'delete',
    error: ProjectError,
  ): OperationResult => {
    operationFailure = new ProjectOpError(error);
    setState({ notice: { kind, error } });
    return { ok: false, error };
  };

  /** Writes the unsaved changes of the session; false when some are left. */
  const saved = async (current: Session | null): Promise<boolean> =>
    current === null || (await current.persistence.saveAll());

  /** The one open question: what to do with its answer. Null while none is open. */
  let onAnswer: ((answer: LeaveAnswer) => void) | null = null;

  const askLeave = (error: Error | null, answered: (answer: LeaveAnswer) => void) => {
    const current = state.session;
    const entry = state.project.manifest.schemas.find((e) => e.id === current?.schemaId);
    onAnswer = answered;
    setState({
      leaveQuestion: { name: entry?.name ?? current?.store.getState().schema.name ?? '', error },
    });
  };

  const answerLeave = (answer: LeaveAnswer) => {
    const answered = onAnswer;
    if (answered === null) return;
    onAnswer = null;
    setState({ leaveQuestion: null });
    answered(answer);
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

  /**
   * `exclusive` for a task with a result. `null` when the task did not run: another operation was running.
   * Started in the same tick (`exclusive` takes the `busy` flag before its first wait).
   */
  const attempt = async <T>(task: () => Promise<T>): Promise<T | null> => {
    let result = null as T | null;
    await exclusive(async () => {
      result = await task();
    });
    return result;
  };

  /** A failed create / rename / delete as seen by the caller; `null` (not done, no error) when it did not run. */
  const outcome = (done: OperationResult | null): OperationResult =>
    done ?? { ok: false, error: null };

  /**
   * Runs `go` (the way out of the open schema) after the question of its unsaved changes is settled.
   * Autosave off and something unsaved: ask. Otherwise save quietly, and ask only when that fails (the
   * error goes into the question). The question is asked OUTSIDE `exclusive`: `flush` of the window
   * waits for the running operation, and an operation that waits for an answer would hang the close.
   * An answer starts its operation in the same breath (`answerLeave` calls `exclusive` at once), so
   * no moment exists where the answer is given and `operation` does not hold it yet.
   * Settles with what `go` returned, or `null` when `go` did not run (busy, "Cancel", unsaved changes left).
   */
  const depart = <T = void>(go: (discard: boolean) => Promise<T> | T): Promise<T | null> =>
    new Promise((resolve) => {
      if (state.busy || state.leaveQuestion !== null) {
        resolve(null);
        return;
      }
      const ask = (error: Error | null) =>
        askLeave(error, (answer) => {
          if (answer === 'cancel') {
            resolve(null);
            return;
          }
          resolve(
            attempt(async () => {
              const discard = answer === 'discard';
              if (!discard && !(await saved(state.session))) {
                setState({ notice: { kind: 'unsaved' } });
                return null;
              }
              return await go(discard);
            }),
          );
        });
      const current = state.session;
      if (current !== null && !callbacks.getAutosave() && current.persistence.hasUnsavedChanges()) {
        ask(null);
        return;
      }
      // when the quiet save fails the question is asked, and its answer settles the promise
      let asked = false;
      void attempt(async () => {
        if (await saved(current)) return await go(false);
        asked = true;
        ask(current?.persistence.lastError ?? null);
        return null;
      }).then((done) => {
        if (!asked) resolve(done);
      });
    });

  const unsavedWork: ProjectSessionCommands['unsavedWork'] = {
    hasUnsavedChanges: () => {
      const current = state.session;
      return (
        current !== null && !discarded.has(current.key) && current.persistence.hasUnsavedChanges()
      );
    },
    lastError: () => state.session?.persistence.lastError ?? null,
    flush: async () => {
      // A question about leaving must not wait for an answer here: the guard of the window asks its own.
      // The second look is for a question the running operation opened (a quiet save that failed).
      answerLeave('cancel');
      // The window must not close in the middle of an operation: a rename is two writes, and the
      // schema file alone would bring the old name back. The operation first (it may still have to
      // queue its writes), then the queue, then the writes of the session that is current by now.
      await operation;
      answerLeave('cancel');
      await queue.idle();
      await state.session?.persistence.flush();
    },
    save: async () => {
      const current = state.session;
      if (current !== null && !discarded.has(current.key)) await current.persistence.save();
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
    select: (id) => {
      if (state.session?.schemaId === id) return;
      // the old schema is gone from the editor after the switch: whatever must be saved is decided first
      void depart(async () => {
        await open(id);
      });
    },
    create: async (name) =>
      outcome(
        await depart<OperationResult>(async () => {
          const result = await queue.change(
            (current) => createSchema(storage, current, name),
            (value) => value.project,
          );
          if (!result.ok) return failOperation('create', result.error);
          install(makeSession(result.value.schema));
          return { ok: true };
        }),
      ),
    rename: async (id, name) =>
      outcome(
        await attempt<OperationResult>(async () => {
          const result = await queue.change(
            (current) => renameSchema(storage, current, id, name),
            (value) => value,
          );
          return result.ok ? { ok: true } : failOperation('rename', result.error);
        }),
      ),
    remove: async (id) =>
      outcome(
        await attempt<OperationResult>(async () => {
          const before = queue.project().manifest.schemas;
          const index = before.findIndex((e) => e.id === id);
          const result = await queue.change(
            (current) => deleteSchema(storage, current, id),
            (value) => value,
          );
          if (!result.ok) return failOperation('delete', result.error);
          if (state.session?.schemaId !== id) return { ok: true };
          // the next schema, or the previous one when the deleted one was last
          const neighbour = before[index + 1] ?? before[index - 1];
          if (neighbour === undefined || !(await open(neighbour.id))) install(null);
          return { ok: true };
        }),
      ),
    leave: () =>
      void depart((discard) => {
        const current = state.session;
        if (discard && current !== null) discarded.add(current.key);
        // The way out is decided. A failed save returned before and left the screen editable.
        frozen = true;
        callbacks.onLeave();
      }),
    answerLeave,
    unsavedWork,
  };
}
