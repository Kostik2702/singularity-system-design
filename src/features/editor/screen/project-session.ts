import { SCHEMA_COMMAND } from '../../../common/constants/editor/schema-command';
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
import { ProjectOpError, type Notice, type OpeningRemoval } from './errors';
import { createProjectWriteQueue } from './project-write-queue';
import { createLazySessionContracts } from './lazy-session-contracts';
import type { SessionContracts } from './session-contracts';

/** One open schema: its own editor state (and so its own history) and its own saving. */
export interface Session {
  /** Changes with every opening, also of the same schema: keys the React subtree. */
  key: number;
  schemaId: string;
  store: EditorStore;
  persistence: Persistence;
  /** The contracts of this schema: nothing of them is read or written until `enter` (NFR-23). */
  contracts: SessionContracts;
  /** How much the opening of the file left out; absent for a schema that was just created. */
  opened?: Readonly<Record<OpeningRemoval, number>>;
  /**
   * Hands over the reversal that waits for the contracts: a way out and the close of the window wait for it
   * (SSD-822). Absent in a session put together by hand.
   */
  trackReversal?(ended: Promise<ReversalEnd>): void;
}

/** How a reversal that waited for the contracts ended; it settles after its notice was shown. */
export interface ReversalEnd {
  notice: Notice | null;
  /** The edge is still there and is not reversed: a way out that waits for it stops. */
  refused: boolean;
  /** `notice` was not shown, its sheet is gone: whoever stops on the refusal shows it. */
  untold: boolean;
}

/** The three answers of the question asked before the open schema is left with changes that would be lost. */
/** What the window asks of the draft of the contracts view: put it in (`leave`), keep it in its field while the guard asks (`hold`), let go (`release`). */
export type DraftRequest = 'leave' | 'hold' | 'release';

export type LeaveAnswer = 'save' | 'discard' | 'cancel';

/** A type of the palette chosen while a schema was being created or renamed (SSD-878). */
export interface LaterNode {
  type: string;
  /** The point of the screen where the type was let go; absent: the middle of the sheet. */
  at?: { x: number; y: number };
}

export interface LeaveQuestion {
  /** The current name of the open schema. */
  name: string;
  /** The error of the write that failed (autosave on); null when autosave is off. */
  error: Error | null;
  /**
   * Half of a linked step is on disk (С-27): the question offers no "Don't save", and `discard` is ignored.
   * Absent counts as false.
   */
  linkedHalfSaved?: boolean;
  /** `error` is of a write of the contracts alone. Absent counts as false. */
  contractsRefused?: boolean;
}

/**
 * How create / rename / remove ended, for the caller that waits on it. `error` is null when the
 * operation did not run to the end without failing: it was refused (another one is running) or the
 * user answered "Cancel" to the question before leaving the open schema.
 */
export type OperationResult = { ok: true } | { ok: false; error: ProjectError | null };

/** What the screen draws; a new object whenever one of the fields changes. */
export interface ProjectSessionState {
  /** As the list shows it: without the schemas of `removed`, the open one excepted (SSD-835). */
  project: Project;
  /** The open schema; null while one is loading, when the project has none, or when opening failed. */
  session: Session | null;
  /** The first schema is still awaited, or the neighbour is being opened after it was deleted meanwhile. */
  loading: boolean;
  /** A switch, creation, deletion or leaving is under way: the sheet must not be edited meanwhile. */
  busy: boolean;
  /**
   * The sheet and the right column are open although `busy`: what the press that began the running create / rename
   * started is carried through (SSD-878).
   */
  unlocked?: boolean;
  /**
   * Another schema is on its way: from the choice of it, or the deletion of the open one, until it opens or does
   * not, the wait for a creation included (SSD-924).
   */
  switching?: boolean;
  /** The latest such change did not happen: the schema chosen is not open, or the deleted one still is. */
  missed?: boolean;
  notice: Notice | null;
  /** Open while the user decides what happens to the unsaved changes of a schema about to be left. */
  leaveQuestion: LeaveQuestion | null;
  /**
   * The schemas known to be lost: removed from the project outside this window and not back yet (SSD-835). The open
   * one can be among them.
   */
  removed: ReadonlySet<string>;
  /**
   * The lost schemas that a write of their sheet by this window brought back, oldest first, each until `takeReturned`;
   * one that is deleted or lost again drops out.
   */
  returned: readonly string[];
  /** The lost schema whose bar was closed: no bar for it until it is lost again (FR-12). */
  hushed: string | null;
  /** The guard of the window is deciding, or the window is going: nothing new comes up over it (FR-21). */
  closing: boolean;
}

/**
 * The bar of the lost open schema stands: with autosave on and unsaved edits it does not, the write brings the
 * window (G-37).
 */
export function barStands(
  { removed, hushed, session }: ProjectSessionState,
  autosave: boolean,
): boolean {
  if (session === null || !removed.has(session.schemaId) || hushed === session.schemaId) {
    return false;
  }

  const { schemaDirty, contractsDirty } = session.store.getState();

  return !(autosave && (schemaDirty || contractsDirty));
}

export interface ProjectSessionCommands {
  report(notice: Notice | null): void;
  select(id: string): void;
  create(name: string): Promise<OperationResult>;
  rename(id: string, name: string): Promise<OperationResult>;
  remove(id: string): Promise<OperationResult>;
  /**
   * Leaves the project screen. A save under way is waited for first, without a time limit. Then, changes that
   * would be lost (autosave off, or a write that failed) are asked about (`leaveQuestion`); otherwise it saves
   * what is unsaved and calls `onLeave`. `select` and `create` do the same before they drop the open schema.
   */
  leave(): void;
  /**
   * The first schema, once read, is not opened while this is held: a name field or the delete question of the list is
   * open, and the screen rebuilt at the opening would lose it (SSD-870). Returns the release.
   */
  holdFirst(): () => void;
  /**
   * The open schema stays after a creation while this is held: something begun over it would be lost (SSD-905).
   * `newer` is told that something else was chosen since: another holder, or a way out; `closing`: the close of the
   * window, where what already holds goes on holding. Returns the release.
   */
  holdOpen?(newer?: (closing?: true) => void): () => void;
  /** Keeps a type of the palette for the schema that is open after the running create / rename; false: add it now. */
  addLater?(node: LaterNode): boolean;
  /** Whether `addLater` would keep a type at this moment; keeps nothing. */
  takesLater?(): boolean;
  /** The kept types for the open session `key`, handed out once; null: none were handed to it. */
  takeLater?(key: number): LaterNode[] | null;
  /** Takes `id` out of `returned`: it was told, or is not to be. */
  takeReturned(id: string): void;
  /** Closes the bar of the lost open schema. */
  hush(): void;
  /** The button of that bar: writes the lost open schema, and its return is not told (FR-20, G-27). */
  saveLost(): void;
  /** The answer to `leaveQuestion`; ignored while no question is open. */
  answerLeave(answer: LeaveAnswer): void;
  /**
   * One stable object that always reads the CURRENT session; for the close guard of the window. It
   * outlives the screen: after `dispose` it still waits for the final write and reports its result.
   */
  unsavedWork: UnsavedWork & {
    /** The latest failure of create / rename / delete or of a waited reversal: a new object each time, null before the first. */
    operationError(): Error | null;
    /**
     * The contracts view hands over how to put the half-typed name or channel of a queue message into the
     * document (FR-98): the window is going away. null when the view is gone. The editor cannot import the
     * contracts feature statically (NFR-07), so the view brings it.
     */
    setDraftFlusher(flush: ((request: DraftRequest) => void) | null): void;
    /**
     * The guard of the window is deciding: a half-typed name of a group > 1 stays in its field until the answer
     * (FR-98); `releaseDrafts` after a "Cancel". Optional for the guard, which calls them when present.
     */
    holdDrafts(): void;
    releaseDrafts(): void;
  };
}

export interface ProjectSession extends ProjectSessionCommands {
  getSnapshot(): ProjectSessionState;
  /** Calls `listener` after every change of the state. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Replaces `getAutosave` and `onLeave` (a screen passes new functions on a new render); read at the moment of use. */
  setCallbacks(callbacks: ProjectSessionCallbacks): void;
  /**
   * Opens the first schema of the project, if it has one. The read holds up no action of the user, and it
   * yields to them: it waits for the running one, and opens nothing once another schema was opened or the
   * first one deleted.
   */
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

/** The commands a key of the sheet sends although the sheet is inert: React Flow listens on the document. */
const REMOVALS: ReadonlySet<string> = new Set([
  SCHEMA_COMMAND.removeNodes,
  SCHEMA_COMMAND.removeEdges,
  SCHEMA_COMMAND.removeSelection,
]);

/** How long a write waits for a pressed pointer to be released; a release that never comes must not hold the screen. */
const POINTER_WAIT_MS = 1000;

/** The controls of the right column (`data-keeps-schema`): a press on one works on the open schema. */
const CONTROL = 'button, input, textarea, select, label, [role=combobox]';

/** How long after the latest press, release or key a window may come up: the second click of a double one is over. */
const INPUT_QUIET_MS = 350;

/**
 * Whether a pointer button is down, as the document sees it. A name field that loses focus to a press
 * starts its write at once; if the write ended and the open schema changed before the button is released,
 * the screen would be rebuilt under the pointer and the browser would never send the `click` (SSD-382).
 */
const pointer = {
  watching: false,
  pressed: false,
  /** Until the end of the task of the press: a blur in it is caused by the press, a later one is not. */
  fresh: false,
  presses: 0,
  /** What the latest press hit: its first button, another one pressed meanwhile is not told apart. */
  target: null as Element | null,
  /** The pointer of the latest press. */
  id: undefined as number | undefined,
  /** A native drag (a type from the palette) is under way. */
  dragging: false,
  /** The presses seen when it began: its end is not the release of a later one. */
  dragPress: 0,
  /** When the latest press, release or key came. */
  at: 0,
  /** The waits for the release, each with the timer of its limit. */
  waiters: new Map<() => void, ReturnType<typeof setTimeout>>(),
};

/** No button is down, nothing is dragged, and the latest input is a while ago (FR-16). */
export const pointerIdle = () =>
  !pointer.pressed && !pointer.dragging && Date.now() - pointer.at >= INPUT_QUIET_MS;

const releasePointer = () => {
  pointer.pressed = false;
  pointer.at = Date.now();

  for (const wake of [...pointer.waiters.keys()]) {
    wake();
  }
};

function watchPointer() {
  if (pointer.watching || typeof document === 'undefined') {
    return;
  }

  pointer.watching = true;
  const down = (event: Event) => {
    if (event.type === 'pointerdown') {
      pointer.id = (event as PointerEvent).pointerId;
    }

    if (!pointer.pressed || event.type === 'pointerdown') {
      pointer.target = event.target as Element | null;
    }

    pointer.pressed = true;
    pointer.fresh = true;
    pointer.at = Date.now();
    const press = (pointer.presses += 1);

    setTimeout(() => {
      if (pointer.presses === press) {
        pointer.fresh = false;
      }
    }, 0);
  };

  // The click follows the release in the same task: a later task is after it.
  // ... unless a newer press came meanwhile: that release is not its release.
  const released = () => {
    const press = pointer.presses;

    setTimeout(() => {
      if (pointer.presses === press) {
        releasePointer();
      }
    }, 0);
  };

  const up = (event: Event) => {
    // another button of the same mouse is still down: it is one press
    if (!(event as MouseEvent).buttons) {
      released();
    }
  };

  document.addEventListener('pointerdown', down, true);
  document.addEventListener('mousedown', down, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('mouseup', up, true);
  // a native drag cancels its pointer at once and goes on: its end is `dragend` (SSD-878)
  document.addEventListener(
    'pointercancel',
    () => {
      if (!pointer.dragging) {
        releasePointer();
      }
    },
    true,
  );
  const dragged = (event: Event) => {
    pointer.dragging = event.type === 'dragstart';

    if (pointer.dragging) {
      // the button is down, whatever the limit said meanwhile, and the waits under way lose their limit
      pointer.pressed = true;
      pointer.dragPress = pointer.presses;

      for (const limit of pointer.waiters.values()) {
        clearTimeout(limit);
      }
    } else if (event.type === 'dragend' && pointer.presses === pointer.dragPress) {
      released();
    }
  };

  for (const type of ['dragstart', 'dragend', 'drop']) {
    document.addEventListener(type, dragged, true);
  }

  document.addEventListener(
    'pointermove',
    (event) => {
      // a move without a button: the end of a drag got lost, and its press with it
      if (!event.buttons && pointer.dragging) {
        pointer.dragging = false;
        released();

        return;
      }

      if (!pointer.pressed) {
        return;
      }

      // a drag reaches the model at its release only: the waits under way lose their limit (SSD-876)
      if (event.buttons) {
        for (const limit of pointer.waiters.values()) {
          clearTimeout(limit);
        }
      }
      // no button and no release seen: it got lost
      else if (event.pointerId === pointer.id) {
        up(event);
      }
    },
    true,
  );
  // A key after the press means a blur that follows is the key's, not the press's (the timer 0 may be 13-30 ms away).
  document.addEventListener(
    'keydown',
    () => {
      pointer.fresh = false;
      pointer.at = Date.now();
    },
    true,
  );
}

/**
 * Settles when the press that caused the running blur is released: at once if there is none, else at the
 * release, or after `POINTER_WAIT_MS` when the pointer did not move. A press that is left from an earlier
 * task (its release never came: a context menu took it) is not the cause of a write started by Enter, Tab or
 * any key: those never wait. `any`: the press under way, whenever it began. A native drag has no limit, nor has
 * `endless`: a move without a button ends it when the release got lost.
 */
function pointerReleased(any = false, endless = false): Promise<void> {
  if (!pointer.pressed || !(any || pointer.fresh)) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      pointer.waiters.delete(wake);
      resolve();
    };

    // a release that never came (outside the window): do not take the next press for this one
    const limit = () => {
      pointer.pressed = false;
      wake();
    };

    const timer = setTimeout(limit, pointer.dragging ? undefined : POINTER_WAIT_MS);

    pointer.waiters.set(wake, timer);

    if (pointer.dragging || endless) {
      clearTimeout(timer);
    }
  });
}

/** A drag is under way, or a button pressed after the `presses`-th press is still down. */
const pressedSince = (presses: number) =>
  pointer.pressed && (pointer.dragging || pointer.presses !== presses);

/** A button pressed on the sheet is down: what it drags or connects is not in the document yet. */
const heldOnSheet = () => pointer.pressed && pointer.target?.closest?.('.react-flow') != null;

/** Waits out a drag under way and the presses made after the `presses`-th one (SSD-878). */
async function laterPressesReleased(presses: number): Promise<void> {
  while (pressedSince(presses)) {
    await pointerReleased(true);
  }
}

/** A button of the pointer is down, whenever it was pressed (SSD-905). */
export const pointerPressed = () => pointer.pressed;

/** Runs `run` now, or once the press under way is let go (SSD-878): what `run` changes would move what is pressed. */
export function whenReleased(run: () => void): void {
  if (!pointer.pressed || !pointer.fresh) {
    run();
  } else {
    void pointerReleased().then(run);
  }
}

/** Presses that began something: a way out of the project chosen before one is off (SSD-949, FR-10). */
let begun = 0;

export const somethingBegun = () => void (begun += 1);

/** `project` without the lost schemas; the open one stays while it is open (SSD-835). */
function listed(project: Project, removed: ReadonlySet<string>, openId?: string): Project {
  const all = project.manifest.schemas;
  const schemas = all.filter((entry) => !removed.has(entry.id) || entry.id === openId);

  if (schemas.length === all.length) {
    return project;
  }

  return { ...project, manifest: { ...project.manifest, schemas } };
}

/** Where a way out goes, as the answer to the question of the unsaved changes needs it. */
interface WayOut {
  go(discard: boolean): unknown;
  /** The schema it opens; absent: out of the project. */
  to?: string;
  /** It was called off after it was chosen. */
  off?(): boolean;
}

/**
 * Holds the project and the open schema, without React. Every change of the project goes through one queue
 * (`project-write-queue.ts`), and select / create / rename / remove / leave run one at a time.
 */
export function createProjectSession(options: ProjectSessionOptions): ProjectSession {
  const { storage, initial } = options;

  watchPointer();
  let callbacks: ProjectSessionCallbacks = options;

  let state: ProjectSessionState = {
    project: initial,
    session: null,
    loading: initial.manifest.schemas.length > 0,
    busy: false,
    notice: null,
    leaveQuestion: null,
    removed: new Set(),
    returned: [],
    hushed: null,
    closing: false,
  };
  const listeners = new Set<() => void>();

  const setState = (patch: Partial<ProjectSessionState>) => {
    const keys = Object.keys(patch) as (keyof ProjectSessionState)[];

    if (keys.every((key) => patch[key] === state[key])) {
      return;
    }

    state = { ...state, ...patch };

    if ('project' in patch || 'session' in patch || 'removed' in patch) {
      state.project = listed(queue.project(), state.removed, state.session?.schemaId);
    }

    for (const listener of [...listeners]) {
      listener();
    }
  };

  /** Lost schemas whose sheet this window has written while `project.json` still has no entry of them (G-30). */
  const unlisted = new Set<string>();
  /** The lost schema that the user asked to save: its return is not told (G-27). */
  let asked: string | null = null;

  /** Forgets what was said about a schema that is not lost any more. */
  const settleLost = (removed: ReadonlySet<string>) => {
    if (asked !== null && !removed.has(asked)) {
      asked = null;
    }

    if (state.hushed !== null && !removed.has(state.hushed)) {
      setState({ hushed: null });
    }
  };

  /** Takes in what an answer of the storage says of lost schemas; `wrote`: see `onAnswer` of the queue. */
  const learn = (result: ProjectResult<unknown>, wrote: boolean) => {
    let removed: ReadonlySet<string>;
    let returned = state.returned;

    if (!result.ok) {
      // a refusal only adds: the next write that passes judges every schema anew
      if (result.error.gone === undefined) {
        return;
      }

      removed = new Set([...state.removed, ...result.error.gone]);
    } else if (wrote) {
      removed = new Set(result.gone);
      const back = result.restored?.filter((id) => unlisted.has(id) && id !== asked) ?? [];

      returned = [...new Set([...returned, ...back])];
      unlisted.clear();
    } else {
      return;
    }

    const known = new Set(queue.project().manifest.schemas.map((entry) => entry.id));

    returned = returned.filter((id) => known.has(id) && !removed.has(id));
    // as before while there is nothing lost and nothing to tell: no change of the state for those
    setState({
      removed: removed.size + state.removed.size > 0 ? removed : state.removed,
      returned: returned.length + state.returned.length > 0 ? returned : state.returned,
    });
    settleLost(state.removed);
  };

  const queue = createProjectWriteQueue({
    storage,
    initial,
    onProject: (project) => setState({ project }),
    onAnswer: learn,
  });
  /** The running select / create / rename / remove / leave; settles also when it failed. */
  let operation: Promise<unknown> = Promise.resolve();
  let operationFailure: Error | null = null;
  /** Counts the operations that ended without doing what was asked; a postponed way out reads it (SSD-382). */
  let failures = 0;
  /**
   * The way out clicked while an operation ran: it goes after it and what was confirmed, unless a renaming or a
   * deletion failed since it was chosen (`failed`: `failures` at that moment).
   */
  let postponed: (WayOut & { failed: number; run(): void }) | null = null;
  /**
   * Set while the running operation is one a press began. The click of that press was chosen at the press, so
   * before a failure that came in between (SSD-382).
   */
  let begunByPress: { presses: number; failures: number } | null = null;
  /** The answer to the question, waiting for the end of what runs and was confirmed (SSD-949, G-24). */
  let answeredLater: (() => void) | null = null;
  /** The running operation is a create / rename, so it may hold its end for a release of the pointer. */
  let postponing = false;
  /** Whether the schema on its way has come; null: none is on its way (SSD-924). */
  let awaited: (() => boolean) | null = null;
  /** The chosen schema that is on its way: the same one is not chosen twice (G-32). */
  let heading: string | null = null;
  /** The deletions confirmed and not ended yet, one entry each. */
  const deleting = new Set<{ id: string }>();
  /** The schema that the way out under way opens: nothing calls it off but its own end. */
  let beingOpened: string | null = null;
  /**
   * The chosen schema that waits is off. The sign goes at once, unless one is being opened or the open one is still to
   * be deleted (SSD-959). `silent`: passed over, nothing is missed.
   */
  const stopAwaiting = (silent?: true) => {
    if (awaited === null) {
      return;
    }

    // the awaited first schema counts as open
    const open = state.session?.schemaId ?? (state.loading ? firstId : undefined);
    const next = beingOpened;

    if (next !== null && next !== open) {
      awaited = () => state.session?.schemaId === next;
    } else if ([...deleting].some((entry) => entry.id === open)) {
      awaited = () => state.session?.schemaId !== open;
    } else if (silent) {
      awaited = null;
      setState({ switching: false, missed: false });
    } else {
      arrive();
    }
  };

  /** An operation failed: the ways out chosen before it are off, so their schema is chosen anew by a click (FR-4). */
  const callOff = () => {
    failures += 1;
    heading = null;
    stopAwaiting();
  };

  const headFor = (arrived: () => boolean, to: string | null = null) => {
    awaited = arrived;
    heading = to;
    setState({ switching: true, missed: false });
  };

  const arrive = () => {
    if (awaited === null) {
      return;
    }

    const missed = !awaited();

    awaited = null;
    heading = null;
    setState({ switching: false, missed });
  };

  /** Settles when the pointer that was down at the start of the running create / rename is released. */
  let pointerHeld: Promise<void> = Promise.resolve();
  /** Whether the open schema changed since the running operation was asked for: at the press, or at the answer. */
  let editedSince = () => false;
  /** The press that began the running create / rename went to a control of the right column. */
  let kept = false;
  /** The user has worked on the open schema since the running operation was asked for (SSD-876, SSD-878). */
  const worked = () => kept || editedSince();
  /** The holders of `holdOpen`. */
  const over = new Set<{ newer?: (closing?: true) => void }>();
  const supersede = (closing?: true) => {
    for (const held of [...over]) {
      held.newer?.(closing);
    }
  };

  const holdOpen = (newer?: (closing?: true) => void) => {
    supersede();
    const held = { newer };

    over.add(held);

    return () => void over.delete(held);
  };

  /** Renamings and deletions confirmed during an operation, run after it one by one (SSD-905). `drop`: never. */
  const confirmed: ((drop?: true) => void)[] = [];
  /** From an operation to the end of the last confirmed one, the ticks between them included. */
  let following = false;
  /** Runs a renaming or a deletion, after the operation under way if there is one. */
  const inTurn = (run: () => Promise<OperationResult>): Promise<OperationResult> => {
    if (!following) {
      return run();
    }

    return new Promise((resolve, reject) => {
      confirmed.push((drop) => {
        if (drop) {
          resolve({ ok: false, error: null });
        } else {
          run().then(resolve, reject);
        }
      });
    });
  };

  /** The new schema is not opened over what the user does with the open one. */
  const stays = () => worked() || over.size > 0 || confirmed.length > 0;
  /** The running creation asked nothing about the unsaved changes: the open schema stayed then (SSD-905). */
  let unasked = false;
  /** Schemas this window has deleted: a second yes to the same question is done already (SSD-905). */
  const deleted = new Set<string>();
  /** The presses seen when the latest creation was asked for: a later one is waited for before the schema changes. */
  let pressesAtCreate = 0;
  /** A create, or a renaming begun by a press: only these keep a type of the palette for later (SSD-837). */
  let takesNodes = false;
  let waiting: LaterNode[] = [];
  const takesLater = () => state.busy && takesNodes && !worked();
  /** The kept types, given to the session that is open once it is decided which one that is. */
  let handed: { key: number; nodes: LaterNode[] } | null = null;
  const hand = () => {
    if (state.session !== null) {
      handed = { key: state.session.key, nodes: waiting.splice(0) };
    }
  };

  const watchEdits = () => {
    const store = state.session?.store;
    const before = store?.getState();

    return () => {
      const now = store?.getState();

      return now?.schemaRev !== before?.schemaRev || now?.contractsRev !== before?.contractsRev;
    };
  };

  /** The reversal that waits for the contracts; null when none, also once its schema or the screen is gone. */
  let reversing: Promise<ReversalEnd> | null = null;
  /** The latest refused one (a postponed way out compares it with the one at its choice) and the latest notice. */
  let refusal: ReversalEnd | null = null;
  let reversalNotice: Notice | null = null;
  const sayIfUntold = (end: ReversalEnd) => {
    if (end.untold) {
      setState({ notice: end.notice });
    }
  };

  /** Its schema or the screen is gone: whoever waits for it stops at once, and nothing of it is told. */
  let dropReversal = () => {};
  const trackReversal = (done: Promise<ReversalEnd>) => {
    let dropped = false;
    const left = new Promise<null>((resolve) => {
      dropReversal = () => {
        dropped = true;
        reversing = null;
        resolve(null);
      };
    });
    // noted also for a dropped one: its sheet may still show it, and `install` takes it down
    const said = done.then((end) => {
      reversalNotice = end.notice;

      return end;
    });

    reversing = Promise.race([said, left]).then((end) => {
      if (end === null || dropped) {
        return { notice: null, refused: true, untold: false };
      }

      reversing = null;

      if (end.refused) {
        refusal = end;
        operationFailure = new Error('The edge is not reversed');
        heading = null;

        // the schema chosen and still waiting will not be opened; a way out under way says so itself
        if (postponed?.to !== undefined) {
          stopAwaiting();
        }
      }

      return end;
    });
  };

  let keyCounter = 0;
  /** The schema that `start` opens by itself; `loading` says whether it is still awaited. */
  const firstId = initial.manifest.schemas[0]?.id;
  /** The way out went through: a first schema read after it is not opened. */
  let departed = false;
  let holds = 0;
  /** Settles when the last holder let go, and the press that made it let go is over (SSD-382). Null: never held. */
  let unheld: Promise<void> | null = null;
  let lift = () => {};
  const holdFirst = () => {
    if (holds === 0) {
      unheld = new Promise((resolve) => {
        lift = () => resolve(pointerReleased());
      });
    }

    holds += 1;
    let held = true;

    return () => {
      if (!held) {
        return;
      }

      held = false;
      holds -= 1;

      if (holds === 0) {
        lift();
      }
    };
  };

  const writeSchema = (schema: SchemaFile, onlyGone?: true) => {
    // read before the answer is taken in (`learn`), which forgets it
    let silent = false;
    let given: Project | null = null;

    return queue
      .change(
        (current) => {
          // A rename goes around the editor state, so the name in `project.json` is the current one.
          const entry = current.manifest.schemas.find((e) => e.id === schema.id);
          const named = entry === undefined ? schema : { ...schema, name: entry.name };

          silent = asked === schema.id;
          given = current;

          return saveSchema(storage, current, named, { onlyGone });
        },
        (value) => value,
      )
      .then((result) => {
        // the writer reads the flags: the file is on disk (maybe not the one `project.json` names), the next cycle
        // repeats it with the stamp
        if (!result.ok) {
          // the sheet is on disk and only its record is not: the write that brings that returns the schema
          if (result.error.schemaWritten && result.error.gone?.includes(schema.id)) {
            unlisted.add(schema.id);
          }

          throw Object.assign(new ProjectOpError(result.error), {
            schemaWritten: result.error.schemaWritten === true,
            schemaMoved: result.error.schemaMoved === true,
            schemaLost: result.error.schemaLost === true,
            foreignProject: result.error.code === 'project_mismatch',
            sheetKept: result.error.sheetKept === true,
          });
        }

        const sheetKept = result.sheetKept === true;

        // found on disk (G-44): nothing is written, and it is not lost
        if (result.value === given) {
          const removed = new Set(state.removed);

          removed.delete(schema.id);
          setState({ removed });
          settleLost(removed);

          return { sheetKept };
        }

        // lost, and back with this very write
        if (result.lost && !silent && !state.returned.includes(schema.id)) {
          setState({ returned: [...state.returned, schema.id] });
        }

        return { schemaReturned: result.restored?.includes(schema.id) === true, sheetKept };
      });
  };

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

  /**
   * A way out is under way (it waits for a save, saves, or opens what comes next): Delete must not take
   * anything off a sheet that is shown as unavailable (FR-7).
   */
  let departing = false;
  /**
   * A button held on the sheet: what is being dragged or connected reaches the document at the release only, so a
   * way out decides what to save after it, however long it is held (SSD-952). The sheet stays live for that.
   * A creation and a renaming wait by their own rules (`pointerHeld`). True: it waited, so a write or a reversal
   * may have been started meanwhile.
   */
  const gestureEnds = async (): Promise<boolean> => {
    if (postponing || !heldOnSheet()) {
      return false;
    }

    setState({ unlocked: true });
    await pointerReleased(true, true);
    setState({ unlocked: false });

    return true;
  };

  /** A reversal was refused since `chosenAt`: it has ended, so `settled` cannot see it (SSD-822). */
  const refusedSince = (chosenAt: ReversalEnd | null): boolean => {
    if (refusal === chosenAt) {
      return false;
    }

    sayIfUntold(refusal!);

    return true;
  };

  const whileDeparting = async <T>(task: () => Promise<T>): Promise<T> => {
    departing = true;

    try {
      return await task();
    } finally {
      departing = false;
      beingOpened = null;
    }
  };

  /** The one place where commands enter the document: every handle, the palette and the keys go through these three. */
  const freezable = (store: EditorStore) => {
    const { dispatch, undo, redo } = store.getState();

    store.setState({
      // `ok`: a refusal would put a notice on a screen that is going away
      dispatch: (command, options) =>
        frozen || (departing && !state.unlocked && REMOVALS.has(command.type))
          ? { ok: true }
          : dispatch(command, options),
      undo: () => {
        if (!frozen) {
          undo();
        }
      },
      redo: () => {
        if (!frozen) {
          redo();
        }
      },
    });

    return store;
  };

  const makeSession = (schema: SchemaFile, opened?: Session['opened']): Session => {
    const store = freezable(createEditorStore(schema));

    keyCounter += 1;
    const key = keyCounter;
    // `persistence` needs the write of the contracts, and the contracts need `persistence.contractsSettled`
    // (read at the time of a `leave`, long after `persistence` is made)
    const parts = createLazySessionContracts({
      storage,
      queue,
      store,
      schemaId: schema.id,
      contractsSettled: () => persistence.contractsSettled(),
      isCurrent: () => state.session?.key === key,
      onAside: ({ path, dropped, other }, cause) =>
        setState({
          notice:
            cause === 'startedOver'
              ? { kind: 'contractsStartedOver', path, ...(typeof other === 'object' && { other }) }
              : {
                  kind: 'contractsAside',
                  path,
                  ...(dropped && { dropped }),
                  ...(other && { other }),
                },
        }),
    });
    const persistence = createPersistence({
      store,
      saveSchema: writeSchema,
      saveContracts: parts.write,
      getAutosave: () => !discarded.has(key) && callbacks.getAutosave(),
      // "Save" of the header and of the keys is the button of the bar while nothing is edited (G-45)
      gone: () => {
        const { schemaDirty, contractsDirty } = store.getState();

        if (schemaDirty || contractsDirty || !barStands(state, callbacks.getAutosave())) {
          return false;
        }

        asked = schema.id;

        return true;
      },
    });

    // The notice "unsaved" holds only while something is unsaved (SSD-903). The state is followed, not the end of a
    // write: an undo down to what is written writes nothing. `dispose` of the persistence drops the listener.
    persistence.subscribe(() => {
      if (persistence.status === 'saved' && state.notice?.kind === 'unsaved') {
        setState({ notice: null });
      }
    });
    const { contracts } = parts;

    return { key, schemaId: schema.id, store, persistence, contracts, trackReversal, opened };
  };

  /**
   * A create, rename or remove wrote `project.json` and may have brought the record of the open schema back: its loaded
   * contracts go beside it at once (FR-25, G-41). False: they are still not written, or the schema waits for a write.
   */
  const bringContracts = async (result: ProjectResult<unknown>): Promise<boolean> => {
    const current = state.session;

    if (!result.ok || current === null || !result.restored?.includes(current.schemaId)) {
      return true;
    }

    return discarded.has(current.key) || current.persistence.bringContracts();
  };

  /**
   * A save asked for while the next schema was made or read (Ctrl+S on a lost one) ends before the open one is
   * closed. False: it was refused, and what it did not write is only in memory (SSD-946). After "Don't save"
   * (`discard`) its error holds nothing.
   */
  const saveEnded = async (discard: boolean): Promise<boolean> => {
    const persistence = state.session?.persistence;
    const underWay = persistence?.underWay() ?? null;

    if (underWay !== null) {
      await underWay;
    }

    return discard || (persistence?.lastError ?? null) === null;
  };

  const install = (next: Session | null) => {
    state.session?.persistence.dispose();
    // one patch: an opened schema (or none left after a delete) ends the wait for the first one for good.
    // What a reversal said is about the schema left behind: not shown over another one.
    const notice = state.notice === reversalNotice ? null : state.notice;

    setState({ session: next, loading: false, notice });
  };

  /**
   * `first`: the read of the first schema by `start`, which yields to what the user did meanwhile. `quiet`: a schema
   * found to be removed from the project is passed over without a notice (FR-14). `ready`: asked once the schema is
   * read, right before it replaces the open one; false keeps that one.
   */
  const open = async (
    id: string,
    first = false,
    quiet = false,
    ready?: () => Promise<boolean>,
  ): Promise<boolean> => {
    const result = await loadSchema(storage, queue.project(), id);

    if (!result.ok) {
      learn(result, false);
    }

    if (first) {
      // after the running operation and the way out postponed behind it (SSD-382: not under a pressed pointer),
      // and after whoever holds it back (not in `operation`: a way out and `flush` do not wait for a field).
      // A failed read rebuilds nothing: it is told without that last wait.
      let waited: Promise<unknown>;
      let freed: Promise<void> | null;

      do {
        waited = operation;
        await waited;
        freed = result.ok ? unheld : null;

        if (freed !== null) {
          await freed;
        }
      } while (operation !== waited || (result.ok && unheld !== freed));

      if (!state.loading || departed) {
        return false;
      }
    }

    if (!result.ok) {
      if (quiet && result.error.removed) {
        return false;
      }

      // the notice of a failed action of the user stays in front of them
      if (first && state.notice !== null) {
        return false;
      }

      const name = queue.project().manifest.schemas.find((e) => e.id === id)?.name ?? id;

      setState({ notice: { kind: 'load', name, error: result.error } });

      return false;
    }

    // An old file edited by hand may hold an edge at a note. The cleaned schema is the opened state, not
    // an edit: no history entry, no dirty flag; the file is rewritten by the next ordinary save.
    const { schema, removed } = dropNoteEdges(result.value);
    const orphanLayout = result.orphanLayout ?? 0;
    // the header is built anew with the next schema: not under a button pressed there, or its click is lost
    const headerPressed = () =>
      !first && pointer.pressed && pointer.target?.closest?.('[data-top-bar]');

    do {
      if (headerPressed()) {
        await pointerReleased(true);
      }

      // after that wait: the click of the press may have asked for a save
      if (ready !== undefined && !(await ready())) {
        return false;
      }
    } while (headerPressed());

    install(makeSession(schema, { noteEdgesDropped: removed, orphanLayout }));

    return true;
  };

  /** A failed create / rename / delete: the notice for the screen, and the record for the close guard; the result for the caller. */
  const failOperation = (
    kind: 'create' | 'rename' | 'delete',
    error: ProjectError,
  ): OperationResult => {
    operationFailure = new ProjectOpError(error);
    callOff();
    setState({ notice: { kind, error } });

    return { ok: false, error };
  };

  /** Writes the unsaved changes of the session; false when some are left. */
  const saved = async (current: Session | null): Promise<boolean> =>
    current === null || (await current.persistence.saveAll());

  /**
   * The contracts of a linked step are on disk and the schema is not (С-27): the session must not be discarded.
   * Not when the last failure says the folder holds another project: nothing there is left to keep (SSD-799).
   */
  const halfSaved = (): boolean => {
    const current = state.session;

    if (current === null || discarded.has(current.key)) {
      return false;
    }

    const failure = current.persistence.lastError;
    const foreign =
      failure instanceof ProjectOpError && failure.projectError.code === 'project_mismatch';

    return !foreign && current.store.getState().linkedHalfSaved;
  };

  /** The one open question: what to do with its answer. Null while none is open. */
  let onAnswer: ((answer: LeaveAnswer) => void) | null = null;
  /** Stops following the saves made under the open question. */
  let unwatchSaves = () => {};

  const questionWith = (failure: Persistence['failure']): LeaveQuestion => {
    const current = state.session;
    const entry = state.project.manifest.schemas.find((e) => e.id === current?.schemaId);

    return {
      name: entry?.name ?? current?.store.getState().schema.name ?? '',
      error: failure?.error ?? null,
      ...(halfSaved() ? { linkedHalfSaved: true } : {}),
      ...(failure?.contracts ? { contractsRefused: true } : {}),
    };
  };

  const askLeave = (failure: Persistence['failure'], answered: (answer: LeaveAnswer) => void) => {
    const persistence = state.session?.persistence;

    onAnswer = answered;
    setState({ leaveQuestion: questionWith(failure) });
    // A save may run under the question (Ctrl+S, the timer): its end changes what the question says (FR-8)
    unwatchSaves =
      persistence?.onSaveEnd(() =>
        setState({ leaveQuestion: questionWith(persistence.failure) }),
      ) ?? (() => {});
  };

  const answerLeave = (answer: LeaveAnswer) => {
    const answered = onAnswer;

    if (answered === null) {
      return;
    }

    // Not only a hidden button: a programmatic `discard` must not drop the session either; the question stays open.
    // With the button shown, the disk is looked at after the save under way (`discardThen`).
    if (answer === 'discard' && state.leaveQuestion?.linkedHalfSaved === true) {
      return;
    }

    unwatchSaves();
    onAnswer = null;
    setState({ leaveQuestion: null });
    answered(answer);
  };

  /**
   * A way out (`select`, `leave`) asked while an operation runs waits for its end.
   * Only the last one waits: it is the latest intent of the user, and a second click on the same thing
   * must not run twice. It does not run when a rename or a deletion failed after it was chosen (the notice or
   * the question of the failure must stay in front of the user, and `select` would clear the notice); one chosen
   * after the failure runs as any click made over the notice. Nor does it run when the way out was decided
   * meanwhile (the window closes). While the question of the unsaved changes is open it is kept for the answer.
   * `postpones`: such an operation started with a pointer button down does not end before the release
   * (`pointerHeld`): the click of that press then comes while it still runs, and lands in the waiting slot.
   * `operation` covers the hold and the postponed way out that starts at the end.
   * What was confirmed during an operation runs after it (SSD-905, SSD-949), each started by the end of the
   * one before in the same tick, so `operation` covers them too; the way out goes after the last. Their start
   * keeps the notice of the one before.
   * `keeps`: the open schema stays open under it, so a sheet already held by a button stays live until the release
   * (SSD-958).
   */
  const exclusive = async (
    task: () => Promise<void>,
    postpones?: 'create' | 'rename',
    keeps = postpones !== undefined,
  ) => {
    if (state.busy) {
      return;
    }

    const notice = following ? state.notice : null;

    following = true;
    unasked = false;
    postponing = postpones !== undefined;
    pointerHeld = postponing ? pointerReleased() : Promise.resolve();
    const held = pointerHeld;
    // what the press that began it started goes on on a live screen (SSD-878)
    const pressed = postponing && pointer.pressed && pointer.fresh;

    kept = pressed && pointer.target?.closest?.(CONTROL)?.closest('[data-keeps-schema]') != null;
    begunByPress = pressed ? { presses: pointer.presses, failures } : null;
    takesNodes = pressed || postpones === 'create';
    editedSince = watchEdits();
    const inHand = keeps && !pressed && heldOnSheet();
    let finished = false;

    setState({ busy: true, unlocked: pressed || inHand, notice });

    if (pressed) {
      void held.then(() => setState({ unlocked: worked() }));
    }

    // a release that comes after the end changes nothing: the next operation decides anew
    if (inHand) {
      void pointerReleased(true, true).then(() => {
        if (!finished) {
          setState({ unlocked: worked() });
        }
      });
    }

    const running = task();
    let thrown: { error: unknown } | null = null;
    // Settles also when the task failed; the failure is reported by the task itself (a notice).
    const ended = (async () => {
      try {
        await running;
      } catch (error) {
        thrown = { error };
        callOff();
      }

      await held;

      // The open schema takes every type kept during its renaming, however late it came (the write may end long
      // before the release) and however the write ended.
      if (postpones === 'rename') {
        hand();
      }

      postponing = false;
      finished = true;
      setState({ busy: false, unlocked: false });

      // the screen adds the kept types before the schema is left or written by the guard of the window
      if (handed !== null && handed.nodes.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      const step = confirmed.shift();

      if (step !== undefined) {
        step();

        return;
      }

      following = false;
      const answered = answeredLater;

      answeredLater = null;

      if (answered !== null) {
        answered();
      } else if (state.leaveQuestion === null) {
        const next = postponed;

        postponed = null;

        if (next !== null && failures === next.failed && !frozen) {
          next.run();
        }
      }

      // nothing runs that could still bring it
      if (!state.busy && !following) {
        arrive();
      }
    })();

    operation = ended;
    await ended;

    if (thrown !== null) {
      throw (thrown as { error: unknown }).error;
    }
  };

  /**
   * `exclusive` for a task with a result. `null` when the task did not run: another operation was running.
   * Started in the same tick (`exclusive` takes the `busy` flag before its first wait).
   */
  const attempt = async <T>(
    task: () => Promise<T>,
    postpones?: 'create' | 'rename',
    keeps?: boolean,
  ): Promise<T | null> => {
    let result = null as T | null;

    await exclusive(
      async () => {
        result = await task();
      },
      postpones,
      keeps,
    );

    return result;
  };

  /** A failed create / rename / delete as seen by the caller; `null` (not done, no error) when it did not run. */
  const outcome = (done: OperationResult | null): OperationResult =>
    done ?? { ok: false, error: null };

  /**
   * The way out after "Don't save" (FR-8). From the answer until the end of `go` no new save of this schema
   * starts, neither by the way out nor by the timer; a save under way is waited for and the disk is looked at
   * after it: with half of a linked step there `halfway` runs instead of `go`. When the way out did not happen
   * (the other schema was not opened or created), the schema stays, unsaved and saved as usual again.
   */
  const discardThen = async <T>(
    go: (discard: boolean) => Promise<T> | T,
    halfway: () => null,
  ): Promise<T | null> => {
    const current = state.session;

    if (current === null) {
      return await go(true);
    }

    const release = current.persistence.hold();

    try {
      const underWay = current.persistence.underWay();

      if (underWay !== null) {
        await underWay;
      }

      return halfSaved() ? halfway() : await go(true);
    } finally {
      if (state.session === current && !discarded.has(current.key)) {
        release();
      }
    }
  };

  /** Waits for the reversal and for the save under way until neither is left; false: the way out stops. */
  const settled = async (current: Session | null): Promise<boolean> => {
    for (;;) {
      const underWay = current?.persistence.underWay() ?? null;

      if (reversing !== null) {
        const end = await reversing;

        if (end.refused) {
          sayIfUntold(end);

          return false;
        }

        // the reversal that was waited for is not an edit made during the creation (SSD-876)
        editedSince = watchEdits();
      } else if (underWay !== null) {
        await underWay;
      } else {
        return true;
      }
    }
  };

  /**
   * Runs `go` (the way out of the open schema) after the question of its unsaved changes is settled.
   * A waiting reversal and a save under way are waited for first, without a time limit, and the rest is decided
   * after them, by what is unsaved and by the autosave setting of that moment (FR-5); with autosave off no save
   * is started by the way out. Autosave off and something unsaved: ask. Otherwise save quietly, and ask only when that fails (the
   * error goes into the question). The question is asked OUTSIDE `exclusive`: `flush` of the window
   * waits for the running operation, and an operation that waits for an answer would hang the close.
   * An answer starts its operation in the same breath (`answerLeave` calls `exclusive` at once), or at the
   * end of what runs and was confirmed, so `operation` holds it either way. It goes where the latest way out
   * chosen meanwhile goes, and nowhere when a rename or a deletion failed since that one was chosen (since the
   * question, if none).
   * Settles with what `go` returned, or `null` when `go` did not run (busy, "Cancel", unsaved changes left).
   * `again` runs the same way out once more; with it, a call that meets a running operation
   * is postponed to the end of that operation instead of being refused (SSD-382). `postpones`: this
   * departure is a creation: no way out takes its place.
   */
  const depart = <T = void>(
    go: (discard: boolean) => Promise<T> | T,
    {
      again,
      postpones,
      to,
      off,
    }: { again?: () => void; postpones?: 'create' } & Pick<WayOut, 'to' | 'off'> = {},
  ): Promise<T | null> =>
    new Promise((resolve, reject) => {
      const heads = (target: string | undefined) => {
        if (target !== undefined) {
          headFor(() => state.session?.schemaId === target, target);
        }
      };

      /** The way out to `target` stops here; a schema chosen meanwhile stays on its way. */
      const dropped = (target: string | undefined) => {
        beingOpened = null;

        if (heading === null || heading === target) {
          heading = null;
          stopAwaiting();
        }

        return null;
      };

      if (off?.()) {
        resolve(null);

        return;
      }

      if (following && again !== undefined && state.leaveQuestion === null) {
        supersede();
        const failed = begunByPress?.presses === pointer.presses ? begunByPress.failures : failures;

        // the latest choice stands: a way out of the project calls the chosen schema off (the open one still to be
        // deleted stays awaited)
        if (to === undefined) {
          heading = null;
          stopAwaiting();
        }
        // chosen before a failure (at the press): off already, so it is not on its way
        else if (failed !== failures) {
          heading = null;
        }
        // the open one, chosen while nothing replaces it, is not on its way
        else if (awaited !== null || postponing || to !== state.session?.schemaId) {
          heads(to);
        }

        const chosenAt = refusal;

        postponed = {
          go,
          to,
          off,
          failed,
          run: () => {
            // a reversal refused since this choice keeps the user here; an earlier one does not (SSD-822)
            if (refusal === chosenAt) {
              again();
            } else {
              sayIfUntold(refusal!);
            }
          },
        };
        resolve(null);

        return;
      }

      if (state.busy || state.leaveQuestion !== null) {
        resolve(null);

        return;
      }

      const ask = (failure: Persistence['failure']) => {
        const failedBefore = failures;

        askLeave(failure, (answer) => {
          if (answer === 'cancel') {
            // the way out chosen after the one asked about goes with it (G-25)
            postponed = null;
            heading = null;
            stopAwaiting();
            resolve(null);

            return;
          }

          // The same question once more, with the reason of the failure, when half of a linked step is
          // on disk: the way out stays closed and the screen has no other notice for it
          let reasked = false;
          const askAgain = () => {
            reasked = true;
            ask(state.session?.persistence.failure ?? null);

            return null;
          };

          const answered = () => {
            let way: WayOut & { failed: number } = { go, to, off, failed: failedBefore };

            // a creation is confirmed itself: no way out takes its place, and no failure stops it
            if (!postpones) {
              // one that was called off does not take the place of the one asked about (FR-10)
              if (!postponed?.off?.()) {
                way = postponed ?? way;
              }

              postponed = null;
            }

            const stopped = !postpones && (failures !== way.failed || way.off?.() === true);

            // the changes are given up only for the way out they were given up for
            if (stopped && answer === 'discard') {
              resolve(null);

              return;
            }

            const answeredTask = async () => {
              if (!stopped) {
                heads(way.to);
                beingOpened = way.to ?? null;
              }

              const chosenAt = refusal;
              const held = await gestureEnds();
              const goOn = way.go as typeof go;

              if (answer === 'discard') {
                return await discardThen(goOn, askAgain);
              }

              if (held && (refusedSince(chosenAt) || !(await settled(state.session)))) {
                return dropped(way.to);
              }

              if (!(await saved(state.session))) {
                beingOpened = null;
                callOff();

                if (halfSaved()) {
                  return askAgain();
                }

                setState({ notice: { kind: 'unsaved' } });

                return null;
              }

              return stopped ? null : await goOn(false);
            };

            const said = state.notice;

            attempt(() => whileDeparting(answeredTask), postpones).then((done) => {
              if (!reasked) {
                resolve(done);
              }
            }, reject);

            // what failed stays said: nothing new was chosen
            if (stopped) {
              setState({ notice: said });
            }
          };

          if (following) {
            answeredLater = answered;
          } else {
            answered();
          }
        });
      };

      const current = state.session;
      // the autosave setting and the unsaved changes of now decide only when nothing is waited for
      const waits = reversing !== null || (current?.persistence.underWay() ?? null) !== null;
      const wouldLose = () =>
        current !== null && !callbacks.getAutosave() && current.persistence.hasUnsavedChanges();

      // a creation asks only once the pointer is let go (SSD-878)
      if (!waits && wouldLose() && !(postpones && pointer.pressed && pointer.fresh)) {
        ask(null);

        return;
      }

      // when the question is asked from the operation below, its answer settles the promise
      let asked = false;
      const askAfter = async () => {
        if (postpones) {
          await pointerHeld;
          await laterPressesReleased(pressesAtCreate);

          // nobody leaves the open schema: nothing to ask
          if (stays()) {
            // so it stays even if what held it is closed by the end: its changes would be dropped
            unasked = true;

            return go(false);
          }
        }

        // a way out that was called off asks nothing (G-30)
        if (off?.()) {
          return null;
        }

        asked = true;
        ask(current?.persistence.failure ?? null);

        return null;
      };

      const quietTask = async () => {
        heads(to);
        beingOpened = to ?? null;
        const chosenAt = refusal;
        const held = await gestureEnds();

        if (held && refusedSince(chosenAt)) {
          return dropped(to);
        }

        if ((held || waits) && !(await settled(current))) {
          return dropped(to);
        }

        if (postpones && wouldLose()) {
          await pointerHeld;
          await laterPressesReleased(pressesAtCreate);

          // the click of that press may have saved the schema or switched the autosave on: decided anew (FR-7)
          if (!(await settled(current))) {
            return dropped(to);
          }
        }

        if (wouldLose()) {
          return askAfter();
        }

        return (await saved(current)) ? await go(false) : askAfter();
      };

      void attempt(() => whileDeparting(quietTask), postpones).then((done) => {
        if (!asked) {
          resolve(done);
        }
      }, reject);
    });

  /**
   * The guard of the window (`beforeunload` on the window, Tauri's close request) asks before the draft of the
   * contracts view reacts to the same event, so it is put into the document first, by whichever question
   * comes first: group 1 is fixed, group > 1 is not put in (it goes away with the window, as "Revert") and stays in its
   * field while the guard asks, so that "Cancel" keeps it (SSD-552, SSD-587).
   */
  let flushDrafts: ((request: DraftRequest) => void) | null = null;

  const unsavedWork: ProjectSessionCommands['unsavedWork'] = {
    setDraftFlusher: (flush) => {
      flushDrafts = flush;
    },
    holdDrafts: () => {
      // the close of the window is a way out: a second "+" is not opened under its question (SSD-905)
      supersede(true);
      setState({ closing: true });
      flushDrafts?.('hold');
    },
    releaseDrafts: () => {
      setState({ closing: false });
      flushDrafts?.('release');
    },
    hasUnsavedChanges: () => {
      flushDrafts?.('leave');
      const current = state.session;

      // a waiting reversal is unsaved work too: a browser tab cannot wait for it, it warns
      return (
        current !== null &&
        !discarded.has(current.key) &&
        (reversing !== null || current.persistence.hasUnsavedChanges())
      );
    },
    lastError: () => state.session?.persistence.lastError ?? null,
    failure: () => state.session?.persistence.failure ?? null,
    linkedHalfSaved: halfSaved,
    holdWrites: () => {
      const persistence = state.session?.persistence;

      if (persistence === undefined) {
        return { done: null, release: () => {} };
      }

      const release = persistence.hold();

      return { done: persistence.underWay(), release };
    },
    onWritesEnd: (listener) => state.session?.persistence.onSaveEnd(listener) ?? (() => {}),
    flush: async () => {
      flushDrafts?.('leave');
      // A question about leaving must not wait for an answer here: the guard of the window asks its own.
      // The second look is for a question the running operation opened (a quiet save that failed).
      answerLeave('cancel');
      // The window must not close in the middle of an operation: a rename is two writes, and the
      // schema file alone would bring the old name back. The operation first (it may still have to
      // queue its writes), then the queue, then the writes of the session that is current by now.
      // A way out that was postponed starts when the operation ends: wait for that one as well.
      let waited: Promise<unknown>;

      // once more for a reversal started while a long write was waited for
      do {
        do {
          waited = operation;
          await waited;
          answerLeave('cancel');

          // after the operation: a delete of the open schema drops the reversal
          if (reversing !== null) {
            sayIfUntold(await reversing);
          }
        } while (operation !== waited || reversing !== null);

        await queue.idle();
        await state.session?.persistence.flush();
      } while (reversing !== null);
    },
    save: async () => {
      if (reversing !== null) {
        await reversing;
      }

      const current = state.session;

      if (current !== null && !discarded.has(current.key)) {
        await current.persistence.save();
      }
    },
    operationError: () => operationFailure,
    freeze: () => {
      frozen = true;
    },
    unfreeze: () => {
      frozen = false;
    },
  };

  /** Deleted here since it was chosen, or its row is still to go: passed over without a word (G-26). */
  const passedOver = (id: string): boolean => {
    if (!deleted.has(id) || queue.project().manifest.schemas.some((e) => e.id === id)) {
      return false;
    }

    if (beingOpened === id) {
      beingOpened = null;
    }

    // not over a third one chosen meanwhile
    if (heading === id || heading === null) {
      heading = null;
      stopAwaiting(true);
    }

    return true;
  };

  const select = (id: string) => {
    if (passedOver(id)) {
      return;
    }

    if (following && id === heading) {
      return;
    }

    // A running create replaces the open schema: a click on the open one is a way out then, taken at the end.
    // The awaited first schema counts as open: it is being read, a second read is not started.
    const opening = state.loading && id === firstId;

    if ((state.session?.schemaId === id || opening) && !following) {
      return;
    }

    // a schema chosen is something begun: "to the projects" pressed before it is off (FR-10)
    somethingBegun();
    // the old schema is gone from the editor after the switch: whatever must be saved is decided first
    void depart(
      async (discard) => {
        // asked again: it can be deleted while the question of the unsaved changes is open
        if (passedOver(id)) {
          return;
        }

        const opened = await open(id, false, false, () => saveEnded(discard));

        // not on its way any more, opened or not: it may be chosen again while the queue goes on
        beingOpened = null;

        // not over a third one chosen meanwhile
        if (heading === id || heading === null) {
          heading = null;

          if (!opened) {
            stopAwaiting();
          }
        }
      },
      { again: () => select(id), to: id },
    );
  };

  const leaveAt = (at: number): void => {
    /** Something was begun since "to the projects" was pressed: the user stays (FR-10). */
    const off = () => begun !== at;

    void depart(
      (discard) => {
        if (off()) {
          return;
        }

        const current = state.session;

        if (discard && current !== null) {
          discarded.add(current.key);
        }

        // The way out is decided. A failed save returned before and left the screen editable.
        frozen = true;
        departed = true;
        callbacks.onLeave();
      },
      { again: () => leaveAt(at), off },
    );
  };

  const leave = () => leaveAt(begun);

  const rename = async (id: string, name: string): Promise<OperationResult> => {
    if (!state.busy) {
      waiting = [];
    }

    return outcome(
      await attempt<OperationResult>(async () => {
        const result = await queue.change(
          (current) => renameSchema(storage, current, id, name),
          (value) => value,
        );

        if (!result.ok) {
          return failOperation('rename', result.error);
        }

        await bringContracts(result);

        return { ok: true };
      }, 'rename'),
    );
  };

  /** `end`: this deletion is over; told before its failure calls the choice off. */
  const remove = async (id: string, end: () => void): Promise<OperationResult> =>
    outcome(
      await attempt<OperationResult>(
        async () => {
          if (deleted.has(id) && !queue.project().manifest.schemas.some((e) => e.id === id)) {
            return { ok: true };
          }

          // the awaited first schema counts as open here and below
          if (state.session?.schemaId === id || (state.loading && id === firstId)) {
            headFor(() => state.session?.schemaId !== id);
          }

          const before = state.project.manifest.schemas;
          const index = before.findIndex((e) => e.id === id);
          let kept: Notice | null = null;
          const result = await queue.change(
            (current) =>
              deleteSchema(storage, current, id, {
                onKept: (file) => {
                  kept = { kind: 'deletedFileKept', name: before[index]!.name, ...file };
                },
              }),
            (value) => value,
          );

          if (!result.ok) {
            end();

            return failOperation('delete', result.error);
          }

          deleted.add(id);

          // the message about a file kept for this one asks to give it back to a schema that is no more (G-16)
          if (state.notice?.kind === 'deletedFileKept' && state.notice.ownerId === id) {
            setState({ notice: null });
          }

          // told last: the refusal of a neighbour, often the owner itself, must not take its place (G-10)
          const tellKept = (): OperationResult => {
            if (kept !== null) {
              setState({ notice: kept });
            }

            return { ok: true };
          };

          // the reversal of a deleted schema matters to nothing
          if (state.session?.schemaId === id) {
            dropReversal();
          }

          await bringContracts(result);

          // the awaited first schema counts as open: its neighbour takes its place
          if (state.session?.schemaId !== id && !(state.loading && id === firstId)) {
            return tellKept();
          }

          // the next schema that is left, else the nearest previous one; a lost one is passed over (FR-14)
          const near = [...before.slice(index + 1), ...before.slice(0, index).reverse()];
          const left = new Set(state.project.manifest.schemas.map((e) => e.id));
          let opened = false;

          for (const next of new Set([...near.map((e) => e.id), ...left])) {
            if (!left.has(next) || state.removed.has(next)) {
              continue;
            }

            opened = await open(next, false, true);

            // any other failure is told, and nothing else is tried
            if (opened || !state.removed.has(next)) {
              break;
            }
          }

          if (!opened) {
            install(null);
          }

          return tellKept();
        },
        undefined,
        // deleting the open one takes what is in hand with it: the sheet closes at once
        state.session?.schemaId !== id && !(state.loading && id === firstId),
      ),
    );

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
      if (firstId === undefined) {
        return;
      }

      // a failed read ends the wait here; an opened schema has ended it in `install`
      void open(firstId, true).then(() => setState({ loading: false }));
    },
    dispose: () => {
      // the write is detached below: nothing can take the reversal, and the window must not wait for it
      dropReversal();
      // nothing confirmed starts after the screen: the project may be open again by then (SSD-905)
      postponed = null;
      answeredLater = null;

      for (const step of confirmed.splice(0)) {
        step(true);
      }

      const current = state.session;

      if (current === null) {
        return;
      }

      const closing = current.persistence.close();

      // The contracts reach the storage queue only after the schema is written, so the storage is told of the whole
      // final save in this very task: a project opened again right now waits for all of it (SSD-805). Never
      // `operation`: the `loadSchema` inside it waits for the writes told here, and the open would not end.
      trackProjectWrite(storage, queue.project().dir, closing);
      void closing.then((result) => {
        if (!result.ok) {
          console.error('The final save of the schema failed', result.error);
        }
      });
    },
    report: (notice) => setState({ notice }),
    select,
    create: async (name) => {
      // not ahead of what runs or was confirmed, also in a tick between two of them (SSD-905)
      if (following) {
        return { ok: false, error: null };
      }

      if (!state.busy) {
        waiting = [];
        pressesAtCreate = pointer.presses;
      }

      return outcome(
        await depart<OperationResult>(
          async (discard) => {
            const result = await queue.change(
              (current) => createSchema(storage, current, name),
              (value) => value.project,
            );

            // the new schema replaces the open one: not under a pressed pointer
            await pointerHeld;
            await laterPressesReleased(pressesAtCreate);

            if (!result.ok) {
              return failOperation('create', result.error);
            }

            // The one place that decides what is open after a creation, and so where the kept types of the palette
            // go. No new schema to open (a failure above, or the contracts of the open one not written: they are
            // only in memory): they are handed to nobody and forgotten (SSD-878). An open one that stays anyway takes
            // them, whatever its write said.
            let free = await bringContracts(result);
            // the new one is to replace the open one, and a button is down: held on the sheet, however long ago
            // it was pressed (SSD-958), or pressed meanwhile
            const underPress = () =>
              !stays() && !unasked && (heldOnSheet() || pressedSince(pressesAtCreate));

            if (free) {
              do {
                if (underPress()) {
                  await (heldOnSheet()
                    ? pointerReleased(true, true)
                    : laterPressesReleased(pressesAtCreate));
                }

                // after that wait: the click of the press may have asked for a save
                free = stays() || unasked || (await saveEnded(discard));
              } while (free && underPress());
            }

            if (free) {
              if (!stays() && !unasked) {
                install(makeSession(result.value.schema));
              }

              hand();
            }

            return { ok: true };
          },
          { postpones: 'create' },
        ),
      );
    },
    rename: (id, name) => inTurn(() => rename(id, name)),
    remove: (id) => {
      // the deletion of the open one that waits its turn: the neighbour is on its way already
      if (following && state.session?.schemaId === id) {
        headFor(() => state.session?.schemaId !== id);
      }

      const entry = { id };

      deleting.add(entry);
      const end = () => void deleting.delete(entry);
      const done = inTurn(() => remove(id, end));

      void done.then(end, end);

      return done;
    },
    leave,
    holdFirst,
    holdOpen,
    takesLater,
    addLater: (node) => {
      if (!takesLater()) {
        return false;
      }

      waiting.push(node);

      return true;
    },
    takeLater: (key) => {
      if (handed?.key !== key) {
        return null;
      }

      const { nodes } = handed;

      handed = null;

      return nodes;
    },
    takeReturned: (id) => {
      if (state.returned.includes(id)) {
        setState({ returned: state.returned.filter((other) => other !== id) });
      }
    },
    hush: () => setState({ hushed: state.session?.schemaId ?? null }),
    saveLost: () => {
      asked = state.session?.schemaId ?? null;
      void state.session?.persistence.save();
    },
    answerLeave,
    unsavedWork,
  };
}
