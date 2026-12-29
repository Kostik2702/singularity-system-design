// First, so the contract commands of the store are registered before the document of this chunk can be `ready`.
import '../../../editor/core/contract-commands';
import type { ContractsPhase, EditorState, EditorStore } from '../../../editor';
import {
  CONTRACTS_FILE_KEYS,
  contractCount,
  emptyContractsFile,
  holdsOrphans,
  type ContractsFile,
} from '../../../model/contracts';
import type { StorageAdapter } from '../../../storage/adapter';
import {
  type AsideMarks,
  contractsFileOf,
  loadContracts,
  saveContracts,
  setAsideContracts,
  type ContractsBase,
  type ContractsSeen,
  type Project,
  type ProjectError,
  type ProjectResult,
} from '../../../storage/projects';
import { contractsBlockOf, ProjectOpError } from './errors';
import type { ProjectWriteQueue } from './project-write-queue';

/** The contracts of the open schema as the session lends them to the screen: read only when asked for (NFR-23). */
export interface SessionContracts {
  /** Entering the view: unloaded | blocked → loading → ready | blocked. While loading — the same load. */
  enter(): Promise<void>;
  /**
   * Back to the schema: while loading the load is cancelled (С-22); when ready the document is released,
   * but only if `persistence.contractsSettled()`: the store does not see a write that has not finished, and
   * a release over it would leave the disk with a state that was undone since. A leave that finds the part
   * unsettled arms the release for the moment it settles (the write ended well, NFR-22b), unless the user
   * entered again meanwhile; a write that failed leaves the document held and the arming standing. What the
   * store itself refuses to release (a step of the contracts is left) stays until the next `leave`.
   */
  leave(): void;
  /** Reads again after a block. */
  retry(): Promise<void>;
  /**
   * "Start over" for a blocked phase: the copy of the present file and an empty one are written through the
   * queue of the project, then the phase is `ready` with an empty document (outside the history). The result
   * is `{ copy }`, the path of the copy of the file that was there (`null` when there was none). `null` when
   * it was refused (the session is gone, another start is running, the phase is not blocked) or failed before
   * the empty file was written: the phase and the disk are as they were. A refusal because `project.json` is
   * unreadable (`manifest_unreadable`) or of another project (`project_mismatch`) rejects with a `ProjectOpError`
   * carrying it. Every other refusal with words of its own - any but a failed write (`io`) - is told to `refused`
   * before the `null` (SSD-835). When only the stamp in `project.json`
   * failed, the disk is already changed (the empty file and the copy lie there): the start counts as done and
   * the stamp is made by the next write of the project.
   */
  startOver(refused?: (error: ProjectError) => void): Promise<{ copy: string | null } | null>;
  /**
   * The document of the store when it is `ready` (with unsaved edits, as the schema), else a read around the
   * store. A file that is not usable is an error with its path: `corrupt`, `newer_version`, `io`,
   * `contracts_path_conflict`; a file of another live schema is `schema_mismatch` (`schemaId` is its owner);
   * a file that is absent while the index promises contracts is `not_found`. No file and no promise: `null`.
   */
  readForExport(): Promise<ProjectResult<ContractsFile | null>>;
  /**
   * The loader of a command from the schema view (the reversal of an edge, 3.5): the same load as `enter`
   * (`beginContractsLoad`; a load that runs is joined, there is no second read; a `blocked` phase is read
   * again), but `inView` is not set. `run` is called synchronously once the load has ended, with the phase it
   * ended in (`ready` or `blocked`). After it, while the view is not entered: a document with no step of the
   * contracts is released when `persistence.contractsSettled()` and the release is armed when it is not,
   * as at `leave`; the store itself refuses to release a document that a step of the contracts is left in (FR-134).
   * A `leave` while the loader waits does not cancel the load (only the load of the entry is cancelled, С-22).
   * `null`: no result — the session is gone or the load was dropped, a "Start over" is writing, or the chunk
   * of this part did not come (not an exception).
   */
  withContracts<T>(run: (phase: ContractsPhase) => T): Promise<T | null>;
}

/** A copy that is to be named: its path and what is said of it. */
export type AsideCopy = AsideMarks & { path: string };
/** What a call tells of the copy it made, if it made one. */
type MadeCopy = AsideMarks & { aside: string | null };

type WriteFailure = Extract<Awaited<ReturnType<typeof saveContracts>>, { ok: false }>;

export interface SessionContractsOptions {
  storage: StorageAdapter;
  queue: ProjectWriteQueue;
  store: EditorStore;
  schemaId: string;
  /** `persistence.contractsSettled()` of the persistence that is built with `write` of this object. */
  contractsSettled: () => boolean;
  /** False once the session is gone (another schema was opened, the project was left): a late result is dropped (С-16). */
  isCurrent: () => boolean;
  /**
   * The copy that was made: by a write of C (`appeared`), or by "Start over" of a file that was there
   * (`startedOver`) (С-21). `dropped`: the copied file of this schema held contracts of edges that the schema never
   * had in this session (SSD-893). `other`: it was not a file of this schema (SSD-968).
   */
  onAside: (copy: AsideCopy, cause: 'appeared' | 'startedOver') => void;
}

export interface SessionContractsParts {
  contracts: SessionContracts;
  /**
   * The write of the contracts part for the persistence: through the queue of the project, with the base of the write.
   * `untouched` (FR-3): the document has no edits of its own; an empty one is then not written at all, another leaves a
   * file that says the same as it is and copies one that says otherwise. `keep` (G-53, G-56): nothing at all is edited and the
   * sheet on the disk was left as it lay, so any file of
   * this schema is left as it is, and an empty document is not written either. Resolves with `schemaLost` when the file was
   * written for a schema that has no record in `project.json` (G-26). A refusal may carry `schemaLost` as well.
   */
  write: (
    doc: ContractsFile,
    untouched?: true,
    keep?: true,
  ) => Promise<{ schemaLost?: true } | void>;
}

/** No contracts in it and no key this format does not know (G-30): such a document is not worth a file of its own. */
const isBlank = (doc: ContractsFile): boolean =>
  Object.values(doc.edges).every((list) => list.length === 0) &&
  Object.keys(doc).every((key) => (CONTRACTS_FILE_KEYS as readonly string[]).includes(key));

export function createSessionContracts(options: SessionContractsOptions): SessionContractsParts {
  const { storage, queue, store, schemaId, contractsSettled, isCurrent, onAside } = options;

  /** What lay on disk when the document was loaded; `ours` after a write of it (3.2.5, item 3). */
  let base: ContractsBase = { kind: 'ours' };
  /** The contracts file the last load read, so the one a block speaks of: "Start over" is about it (G-51). */
  let told: string | undefined;
  /** The token of the load that may still settle; null when none runs or it was cancelled. */
  let active: number | null = null;
  let loading: Promise<void> | null = null;
  /** "Start over" is writing: nothing else starts a load meanwhile. */
  let starting = false;
  /** Between `enter` and `leave`: a document that arrives after the user went back is not installed. */
  let inView = false;
  /** `withContracts` calls that wait for the load or are running: `leave` does not cancel a load they wait on. */
  let loaders = 0;
  /** A `leave` found the document unsettled: release it as soon as the store says the part is settled. */
  let releaseWhenSettled = false;
  let unwatch: (() => void) | null = null;
  /**
   * The copy made by a write of C (or "Start over") that then failed before C itself was written: the repeat
   * reuses it instead of making another (the owner's decision 2026-12-19); the message waits for the write that passes.
   */
  let pendingAside: AsideCopy | null = null;
  /**
   * Null until the session sees contracts of an edge it does not have, in its file. From then on the last text of the
   * file it read or wrote: the base after a write stays `unsure`, so every write looks at the file first (SSD-893).
   */
  let watched: ContractsSeen | null = null;
  const onFile = (text: string | undefined, dropped: boolean): void => {
    if (!dropped && watched === null) {
      return;
    }

    watched = { text, dropped };
    // the written text is in pieces (`serializeContractsSliced`): they are put together here, in a task of their own,
    // not in the one of the next read, where a large file adds up to a long task (NFR-21б)
    setTimeout(() => text?.charCodeAt(0));
  };

  /** What the writes ask and tell of the file, by the edges the session has had. */
  const looking = () => ({ known: store.getState().knownEdges(), onFile });

  const fileOf = (project: Project): string => {
    const entry = project.manifest.schemas.find((e) => e.id === schemaId);

    return contractsFileOf(entry?.file ?? '');
  };

  const pathOf = (project: Project): string => storage.join(project.dir, fileOf(project));
  /** `ours` after a read or a write of C by `project`: with the file, so a write elsewhere reads first. */
  const oursAt = (project: Project): ContractsBase =>
    watched === null ? { kind: 'ours', file: fileOf(project) } : { kind: 'unsure', seen: watched };
  const indexed = (): number =>
    store.getState().schema.edges.reduce((sum, edge) => sum + contractCount(edge), 0);

  const load = async (token: number): Promise<void> => {
    const project = queue.project();
    const settle = (result: Parameters<EditorState['settleContractsLoad']>[1]) =>
      store.getState().settleContractsLoad(token, result);
    let result: Awaited<ReturnType<typeof loadContracts>>;

    try {
      result = await loadContracts(storage, project, schemaId, true);
    } catch {
      // a phase left in `loading` could not be retried
      result = { ok: false, error: { code: 'io', path: pathOf(project) } };
    }

    // the session is gone, or the user went back and the load was cancelled: nothing of it reaches the store
    if (!isCurrent() || active !== token) {
      return;
    }

    told = fileOf(project);

    if (!result.ok) {
      settle({ kind: 'blocked', block: contractsBlockOf(result.error, project) });

      return;
    }

    const loaded = result.value;
    const path = pathOf(project);

    switch (loaded.kind) {
      case 'ours':
        onFile(loaded.text, holdsOrphans(loaded.doc, store.getState().knownEdges()));
        base = oursAt(project);
        settle({ kind: 'doc', doc: loaded.doc });

        return;
      case 'foreign':
        settle({ kind: 'blocked', block: { code: 'foreign', path, ownerId: loaded.ownerId } });

        return;
      case 'leftover':
        // the file of a schema that is not in the project is read as absent; the first write replaces it after a copy
        base = loaded;
        settle({ kind: 'absent', path });

        return;
      case 'absent':
        base = { kind: 'absent' };
        settle({ kind: 'absent', path });

        return;
    }
  };

  const begin = (): Promise<void> => {
    const token = store.getState().beginContractsLoad();

    active = token;
    const run: Promise<void> = load(token).finally(() => {
      if (loading === run) {
        loading = null;
      }

      if (active === token) {
        active = null;
      }
    });

    loading = run;

    return run;
  };

  const disarm = () => {
    releaseWhenSettled = false;
    unwatch?.();
    unwatch = null;
  };

  /** The part may have just settled; asked after the writer finished its own bookkeeping of the write. */
  const releaseIfSettled = () => {
    if (!releaseWhenSettled) {
      return;
    }

    const { kind } = store.getState().contracts;

    if (!isCurrent() || kind !== 'ready') {
      disarm();

      return;
    }

    if (!contractsSettled()) {
      return;
    }

    // refused when a step of the contracts is left: held until the next `leave`, as at an ordinary one
    store.getState().releaseContracts();
    disarm();
  };

  const arm = () => {
    releaseWhenSettled = true;
    // Asked from a microtask, not inside the notification: the writer marks the part saved in that very
    // `set`, and a release nested in it would hand the listeners that follow a state that is already old.
    unwatch ??= store.subscribe(() => queueMicrotask(releaseIfSettled));
  };

  const enter = (): Promise<void> => {
    inView = true;
    disarm();

    if (!isCurrent() || starting) {
      return Promise.resolve();
    }

    const { kind } = store.getState().contracts;

    if (kind === 'loading') {
      return loading ?? Promise.resolve();
    }

    if (kind === 'ready') {
      return Promise.resolve();
    }

    return begin();
  };

  const leave = (): void => {
    inView = false;

    if (!isCurrent()) {
      return;
    }

    const { kind } = store.getState().contracts;

    if (kind === 'loading') {
      // the load is also the one of a loader that joined it: it ends and the loader decides what to release
      if (loaders > 0) {
        return;
      }

      active = null;
      loading = null;
      store.getState().cancelContractsLoad();
    } else if (kind === 'ready') {
      if (contractsSettled()) {
        store.getState().releaseContracts();
      } else {
        arm();
      }
    }
  };

  const withContracts = async <T>(run: (phase: ContractsPhase) => T): Promise<T | null> => {
    if (!isCurrent() || starting) {
      return null;
    }

    loaders += 1;

    try {
      const { kind } = store.getState().contracts;

      if (kind === 'loading') {
        await (loading ?? Promise.resolve());
      } else if (kind !== 'ready') {
        await begin();
      }

      // the session is gone (its late result never reached the store), or the load was dropped
      if (!isCurrent()) {
        return null;
      }

      const phase = store.getState().contracts;

      if (phase.kind !== 'ready' && phase.kind !== 'blocked') {
        return null;
      }

      return run(phase);
    } finally {
      loaders -= 1;

      if (loaders === 0 && !inView && isCurrent() && store.getState().contracts.kind === 'ready') {
        if (contractsSettled()) {
          store.getState().releaseContracts();
        } else {
          arm();
        }
      }
    }
  };

  const startOver: SessionContracts['startOver'] = async (refused) => {
    if (!isCurrent() || starting) {
      return null;
    }

    const phase = store.getState().contracts;

    if (phase.kind !== 'blocked') {
      return null;
    }

    starting = true;

    try {
      // the queue hands back a plain `ProjectResult`: what the write knows beyond the error is kept here
      const seen: { failure?: WriteFailure } = {};
      const result = await queue.change(
        async (current) => {
          const outcome = await setAsideContracts(storage, current, schemaId, {
            reuseAside: pendingAside?.path,
            file: told,
            ...looking(),
          });

          if (!outcome.ok) {
            seen.failure = outcome;
          }

          return outcome;
        },
        (value) => value.project,
      );
      let made: MadeCopy;
      let doc: ContractsFile;

      if (result.ok) {
        made = result.value;
        ({ doc } = result.value);
      } else if (seen.failure?.written) {
        // only the stamp failed: the disk holds the empty file and the copy, the phase follows the disk
        made = seen.failure;
        doc = emptyContractsFile(schemaId);
      } else {
        keepForLater(seen.failure);
        // an unreadable or foreign project.json is not "the folder is not writable": the screen tells the reason
        // (SSD-715, SSD-799)
        const code = seen.failure?.error.code;

        if (code === 'manifest_unreadable' || code === 'project_mismatch') {
          throw new ProjectOpError(seen.failure!.error);
        }

        // the panel's own words are about a folder that is not writable: only a failed write is that (G-41)
        const error = seen.failure?.error;

        if (error && (error.code !== 'io' || error.reading)) {
          refused?.(error);
        }

        return null;
      }

      // after a repeat the file is read before the next write (SSD-864)
      base = seen.failure?.repeated ? { kind: 'unsure' } : oursAt(queue.project());
      // the copy of a call that did not land is named now (FR-5)
      const copy = takeCopy(made);

      if (isCurrent()) {
        // a file that appeared after the read is copied also when the block was "not found"; the dialog of a
        // corrupt or foreign file does not name the copy, so its path is told here, once (С-21)
        if (copy !== null) {
          // a known owner is named whatever the panel was; `dropped` is the reason of an earlier write's copy
          const appeared =
            copy.dropped || (phase.block.code === 'missing' && typeof copy.other !== 'object');

          if (appeared) {
            onAside({ path: copy.path, dropped: copy.dropped }, 'appeared');
          } else {
            onAside(copy, 'startedOver');
          }
        }

        // the user went back meanwhile: the disk is right, the next entry reads it
        if (inView && store.getState().contracts.kind === 'blocked') {
          const token = store.getState().beginContractsLoad();

          store.getState().settleContractsLoad(token, { kind: 'doc', doc });
        }
      }

      return { copy: copy?.path ?? null };
    } finally {
      starting = false;
    }
  };

  const readForExport = async (): Promise<ProjectResult<ContractsFile | null>> => {
    const phase = store.getState().contracts;

    if (phase.kind === 'ready') {
      return { ok: true, value: phase.doc };
    }

    const project = queue.project();
    const result = await loadContracts(storage, project, schemaId);

    if (!result.ok) {
      return result;
    }

    const loaded = result.value;
    const path = pathOf(project);

    if (loaded.kind === 'ours') {
      return { ok: true, value: loaded.doc };
    }

    if (loaded.kind === 'foreign') {
      return { ok: false, error: { code: 'schema_mismatch', path, schemaId: loaded.ownerId } };
    }

    return indexed() > 0
      ? { ok: false, error: { code: 'not_found', path } }
      : { ok: true, value: null };
  };

  /** The copy of a call that failed before C was written: it waits for the call that passes. */
  const keepForLater = (made: MadeCopy | undefined): void => {
    if (made?.aside) {
      pendingAside = { path: made.aside, dropped: made.dropped, other: made.other };
    }
  };

  /** The copy to name: the one this call made, else the one no call has named yet (FR-5). */
  const takeCopy = (made: MadeCopy): AsideCopy | null => {
    const copy =
      made.aside === null
        ? pendingAside
        : { path: made.aside, dropped: made.dropped, other: made.other };

    pendingAside = null;

    return copy;
  };

  /** Once C has landed. */
  const tellAside = (made: MadeCopy): void => {
    const copy = takeCopy(made);

    if (copy !== null && isCurrent()) {
      onAside(copy, 'appeared');
    }
  };

  const write: SessionContractsParts['write'] = async (doc, untouched, keep) => {
    if ((untouched || keep) && isBlank(doc)) {
      return;
    }

    if (untouched) {
      base = { kind: 'unsure', untouched };
    }

    // of this call only: left in `base`, `keep` would keep a later edit off the disk
    const from: ContractsBase = keep ? { kind: 'unsure', keep } : base;
    const seen: { failure?: WriteFailure } = {};
    const result = await queue.change(
      async (current) => {
        const outcome = await saveContracts(storage, current, schemaId, doc, from, {
          reuseAside: pendingAside?.path,
          ...looking(),
        });

        if (!outcome.ok) {
          seen.failure = outcome;
        }

        return outcome;
      },
      (value) => value.project,
    );

    if (!result.ok) {
      // C was written and only the stamp in `project.json` failed: the file is ours, a repeat must not copy it,
      // and the copy made before it is told now, because the repeat will not make one
      if (seen.failure?.written) {
        base = seen.failure.repeated ? { kind: 'unsure' } : oursAt(queue.project());
        tellAside(seen.failure);
      } else {
        // another writer had a hand in the files: the schema file is another's, its contracts path is given away
        // (G-43), or the refusal is that of a repeat. What lies at the path is read before every write until one passes
        // (G-39). After any other refusal the base stands, no new reads
        const { code } = result.error;
        const meddled = code === 'schema_mismatch' || code === 'contracts_path_conflict';

        if ((meddled || seen.failure?.repeated) && base.kind !== 'unsure') {
          base = { kind: 'unsure' };
        }

        // this very call saw the edges for the first time: the next write reads too
        if (base.kind === 'ours' && watched !== null) {
          base = oursAt(queue.project());
        }

        keepForLater(seen.failure);
      }

      // the writer reads the mark: the bytes of C are on disk, the stamp is repeated by the next cycle
      throw Object.assign(new ProjectOpError(result.error), {
        contractsWritten: seen.failure?.written === true,
        schemaLost: result.error.schemaLost === true,
        foreignProject: result.error.code === 'project_mismatch',
      });
    }

    base = oursAt(queue.project());
    tellAside(result.value);

    if (result.lost) {
      return { schemaLost: true };
    }
  };

  return {
    contracts: { enter, leave, retry: enter, startOver, readForExport, withContracts },
    write,
  };
}
