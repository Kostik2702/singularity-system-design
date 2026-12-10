import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  trackProjectWrite,
  type Project,
  type ProjectError,
  type ProjectResult,
} from '../../../storage/projects';
import type { UnsavedWork } from '../../app-context';
import { ProjectOpError, type Notice } from './errors';

/** One open schema: its own editor state (and so its own history) and its own saving. */
export interface Session {
  /** Changes with every opening, also of the same schema: keys the React subtree. */
  key: number;
  schemaId: string;
  store: EditorStore;
  persistence: Persistence;
}

export interface EditorSession {
  project: Project;
  /** The open schema; null while one is loading, when the project has none, or when opening failed. */
  session: Session | null;
  loading: boolean;
  /** A switch, creation, deletion or leaving is under way: the sheet must not be edited meanwhile. */
  busy: boolean;
  notice: Notice | null;
  report(notice: Notice | null): void;
  select(id: string): void;
  create(name: string): void;
  rename(id: string, name: string): void;
  remove(id: string): void;
  /** Saves what is unsaved, then calls `onLeave`; stays and reports when saving fails. */
  leave(): void;
  /**
   * One stable object that always reads the CURRENT session; for the close guard of the window. It
   * outlives the screen: after the unmount it still waits for the final write and reports its result.
   */
  unsavedWork: UnsavedWork & {
    /** The latest failure of create / rename / delete: a new object each time, null before the first. */
    operationError(): Error | null;
  };
}

interface Options {
  storage: StorageAdapter;
  initial: Project;
  /** Read at the moment of every decision of the autosave. */
  getAutosave: () => boolean;
  onLeave: () => void;
}

/**
 * Holds the project and the open schema. Every change of the project goes through one queue, because
 * each repository call rewrites `project.json` from the project value it is given.
 */
export function useEditorSession({
  storage,
  initial,
  getAutosave,
  onLeave,
}: Options): EditorSession {
  const [project, setProjectState] = useState(initial);
  const projectRef = useRef(initial);
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const [loading, setLoading] = useState(initial.manifest.schemas.length > 0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** The running select / create / rename / remove / leave; settles also when it failed. */
  const operation = useRef<Promise<unknown>>(Promise.resolve());
  const operationFailure = useRef<Error | null>(null);
  const keyCounter = useRef(0);

  const setProject = useCallback((next: Project) => {
    projectRef.current = next;
    setProjectState(next);
  }, []);

  const enqueue = useCallback(
    <T>(task: () => Promise<T>): Promise<T> => {
      const run = queue.current.then(task);
      queue.current = run.catch(() => undefined);
      // The task reaches the storage a moment later, and a screen that opens the same project in that
      // moment (the retry after a crash of the sheet) has to wait for it: the storage queue cannot know yet.
      trackProjectWrite(storage, projectRef.current.dir, run);
      return run;
    },
    [storage],
  );

  /** Runs a repository call that returns the changed project; the project is replaced on success. */
  const change = useCallback(
    <T>(call: (project: Project) => Promise<ProjectResult<T>>, toProject: (value: T) => Project) =>
      enqueue(async () => {
        const result = await call(projectRef.current);
        if (result.ok) setProject(toProject(result.value));
        return result;
      }),
    [enqueue, setProject],
  );

  const writeSchema = useCallback(
    (schema: SchemaFile) =>
      change(
        (current) => {
          // A rename goes around the editor state, so the name in `project.json` is the current one.
          const entry = current.manifest.schemas.find((e) => e.id === schema.id);
          const named = entry === undefined ? schema : { ...schema, name: entry.name };
          return saveSchema(storage, current, named);
        },
        (value) => value,
      ).then((result) => {
        if (!result.ok) throw new ProjectOpError(result.error);
      }),
    [storage, change],
  );

  const makeSession = useCallback(
    (schema: SchemaFile): Session => {
      const store = createEditorStore(schema);
      keyCounter.current += 1;
      return {
        key: keyCounter.current,
        schemaId: schema.id,
        store,
        persistence: createPersistence({ store, save: writeSchema, getAutosave }),
      };
    },
    [writeSchema, getAutosave],
  );

  const install = useCallback((next: Session | null) => {
    sessionRef.current?.persistence.dispose();
    sessionRef.current = next;
    setSession(next);
  }, []);

  const open = useCallback(
    async (id: string): Promise<boolean> => {
      const result = await loadSchema(storage, projectRef.current, id);
      if (!result.ok) {
        const name = projectRef.current.manifest.schemas.find((e) => e.id === id)?.name ?? id;
        setNotice({ kind: 'load', name, error: result.error });
        return false;
      }
      // An old file edited by hand may hold an edge at a note. The cleaned schema is the opened state, not
      // an edit: no history entry, no dirty flag; the file is rewritten by the next ordinary save.
      const { schema, removed } = dropNoteEdges(result.value);
      install(makeSession(schema));
      if (removed > 0) setNotice({ kind: 'noteEdgesDropped', count: removed });
      return true;
    },
    [storage, install, makeSession],
  );

  /** A failed create / rename / delete: the notice for the screen, and the record for the close guard. */
  const failOperation = useCallback((kind: 'create' | 'rename' | 'delete', error: ProjectError) => {
    operationFailure.current = new ProjectOpError(error);
    setNotice({ kind, error });
  }, []);

  /** Writes the unsaved changes of the session; false (and a notice) when some are left. */
  const ensureSaved = useCallback(async (current: Session | null): Promise<boolean> => {
    if (current === null) return true;
    const p = current.persistence;
    await p.flush();
    // autosave off, or the write failed
    if (p.hasUnsavedChanges()) await p.save();
    if (p.hasUnsavedChanges()) {
      setNotice({ kind: 'unsaved' });
      return false;
    }
    return true;
  }, []);

  const exclusive = useCallback(async (task: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotice(null);
    const running = task();
    // The failure is reported by the task itself (a notice); the close of the window only waits.
    operation.current = running.catch(() => undefined);
    try {
      await running;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const first = projectRef.current.manifest.schemas[0];
    if (first === undefined) return;
    let cancelled = false;
    void open(first.id).then(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(
    () => () => {
      const current = sessionRef.current;
      if (current === null) return;
      // A cleanup cannot wait, so the final flush runs on its own: `close` detaches the timer and the
      // store at once and, with autosave on, writes until the schema is clean (also what was edited
      // while an earlier write ran) or a write fails. It never rejects; the error stays in
      // `persistence.lastError` of the session this ref still holds.
      void current.persistence.close().then((result) => {
        if (!result.ok) console.error('The final save of the schema failed', result.error);
      });
    },
    [],
  );

  const select = useCallback(
    (id: string) =>
      void exclusive(async () => {
        const current = sessionRef.current;
        if (current?.schemaId === id) return;
        // flush comes first: after the switch the old schema is gone from the editor
        if (!(await ensureSaved(current))) return;
        await open(id);
      }),
    [exclusive, ensureSaved, open],
  );

  const create = useCallback(
    (name: string) =>
      void exclusive(async () => {
        if (!(await ensureSaved(sessionRef.current))) return;
        const result = await change(
          (current) => createSchema(storage, current, name),
          (value) => value.project,
        );
        if (!result.ok) {
          failOperation('create', result.error);
          return;
        }
        install(makeSession(result.value.schema));
      }),
    [exclusive, ensureSaved, change, storage, install, makeSession, failOperation],
  );

  const rename = useCallback(
    (id: string, name: string) =>
      void exclusive(async () => {
        const result = await change(
          (current) => renameSchema(storage, current, id, name),
          (value) => value,
        );
        if (!result.ok) failOperation('rename', result.error);
      }),
    [exclusive, change, storage, failOperation],
  );

  const remove = useCallback(
    (id: string) =>
      void exclusive(async () => {
        const before = projectRef.current.manifest.schemas;
        const index = before.findIndex((e) => e.id === id);
        const result = await change(
          (current) => deleteSchema(storage, current, id),
          (value) => value,
        );
        if (!result.ok) {
          failOperation('delete', result.error);
          return;
        }
        if (sessionRef.current?.schemaId !== id) return;
        // the next schema, or the previous one when the deleted one was last
        const neighbour = before[index + 1] ?? before[index - 1];
        if (neighbour === undefined || !(await open(neighbour.id))) install(null);
      }),
    [exclusive, change, storage, open, install, failOperation],
  );

  const leave = useCallback(
    () =>
      void exclusive(async () => {
        if (!(await ensureSaved(sessionRef.current))) return;
        onLeave();
      }),
    [exclusive, ensureSaved, onLeave],
  );

  const unsavedWork = useMemo<EditorSession['unsavedWork']>(
    () => ({
      hasUnsavedChanges: () => sessionRef.current?.persistence.hasUnsavedChanges() ?? false,
      lastError: () => sessionRef.current?.persistence.lastError ?? null,
      flush: async () => {
        // The window must not close in the middle of an operation: a rename is two writes, and the
        // schema file alone would bring the old name back. The operation first (it may still have to
        // queue its writes), then the queue, then the writes of the session that is current by now.
        await operation.current;
        await queue.current;
        await sessionRef.current?.persistence.flush();
      },
      save: async () => {
        await sessionRef.current?.persistence.save();
      },
      operationError: () => operationFailure.current,
    }),
    [],
  );

  return {
    project,
    session,
    loading,
    busy,
    notice,
    report: setNotice,
    select,
    create,
    rename,
    remove,
    leave,
    unsavedWork,
  };
}
