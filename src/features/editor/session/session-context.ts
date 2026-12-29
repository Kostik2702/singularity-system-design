import type {
  OperationsContext,
  SessionContext,
} from '../../../common/types/features/editor/session-context';
import type {
  ProjectSessionOptions,
  ProjectSessionState,
} from '../../../common/types/features/editor/project-session';
import type { Project, ProjectResult } from '../../../common/types/storage/project';
import { createProjectWriteQueue } from '../screen/project-write-queue';

/** `learn` takes in every answer of the storage to a change of the project. */
export function createSessionContext(
  options: ProjectSessionOptions,
  learn: (context: SessionContext, result: ProjectResult<unknown>, wrote: boolean) => void,
): SessionContext {
  const { storage, initial } = options;
  // the arrows read `context` when they are called, and the queue calls neither of them while it is made
  const context: SessionContext = {
    storage,
    firstId: initial.manifest.schemas[0]?.id,
    queue: createProjectWriteQueue({
      storage,
      initial,
      onProject: (project) => setState(context, { project }),
      onAnswer: (result, wrote) => learn(context, result, wrote),
    }),
    callbacks: options,
    state: createInitialState(initial),
    listeners: new Set(),
    lost: { unlisted: new Set(), savingId: null },
    awaited: {
      arrived: null,
      heading: null,
      deleting: new Set(),
      beingOpened: null,
      deleted: new Set(),
    },
    reversal: { pending: null, refusal: null, notice: null, drop: () => {} },
    later: { takesNodes: false, waiting: [], handed: null },
    firstHold: { holds: 0, unheld: null, lift: () => {} },
    operations: createOperations(),
    sessions: {
      keyCounter: 0,
      departed: false,
      frozen: false,
      discarded: new Set(),
      departing: false,
    },
    question: { onAnswer: null, unwatchSaves: () => {} },
    unsaved: { flushDrafts: null },
  };

  return context;
}

export function setState(context: SessionContext, patch: Partial<ProjectSessionState>): void {
  const keys = Object.keys(patch) as (keyof ProjectSessionState)[];

  if (keys.every((key) => patch[key] === context.state[key])) {
    return;
  }

  context.state = { ...context.state, ...patch };

  if ('project' in patch || 'session' in patch || 'removed' in patch) {
    const { state, queue } = context;

    state.project = listed(queue.project(), state.removed, state.session?.schemaId);
  }

  for (const listener of [...context.listeners]) {
    listener();
  }
}

export function addListener(context: SessionContext, listener: () => void): () => void {
  context.listeners.add(listener);

  return () => {
    context.listeners.delete(listener);
  };
}

/** The awaited first schema counts as open. */
export function isCountedOpen(context: SessionContext, id: string): boolean {
  return (
    context.state.session?.schemaId === id || (context.state.loading && id === context.firstId)
  );
}

/** The user has worked on the open schema since the running operation was asked for (SSD-876, SSD-878). */
export function hasWorked(context: SessionContext): boolean {
  return context.operations.pressedControl || context.operations.editedSince();
}

/** `project` without the lost schemas; the open one stays while it is open (SSD-835). */
function listed(project: Project, removed: ReadonlySet<string>, openId?: string): Project {
  const all = project.manifest.schemas;
  const schemas = all.filter((entry) => !removed.has(entry.id) || entry.id === openId);

  if (schemas.length === all.length) {
    return project;
  }

  return { ...project, manifest: { ...project.manifest, schemas } };
}

function createInitialState(initial: Project): ProjectSessionState {
  return {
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
}

function createOperations(): OperationsContext {
  return {
    running: Promise.resolve(),
    failure: null,
    failureCount: 0,
    postponed: null,
    begunByPress: null,
    answeredLater: null,
    postponing: false,
    pointerHeld: Promise.resolve(),
    editedSince: () => false,
    pressedControl: false,
    openHolders: new Set(),
    confirmed: [],
    following: false,
    unasked: false,
    pressesAtCreate: 0,
  };
}
