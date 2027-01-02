import type {
  OperationsContext,
  SessionContext,
} from '@/common/types/features/editor/session/session-context';
import type {
  ProjectSessionOptions,
  ProjectSessionState,
} from '@/common/types/features/editor/session/project-session';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import { createProjectWriteQueue } from '@/features/editor/screen/project-write-queue';

export function createSessionContext(
  options: ProjectSessionOptions,
  learn: (context: SessionContext, result: ProjectResult<unknown>, hasWritten: boolean) => void,
): SessionContext {
  const { storage, initial } = options;
  // The arrows read `context` when they are called, and the queue calls neither of them while it is
  // made
  const context: SessionContext = {
    storage,
    firstId: initial.manifest.schemas[0]?.id,
    queue: createProjectWriteQueue({
      storage,
      initial,
      onProject: (project) => setState(context, { project }),
      onAnswer: (result, hasWritten) => learn(context, result, hasWritten),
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
    later: { canTakeNodes: false, waiting: [], handed: null },
    firstHold: { holds: 0, unheld: null, lift: () => {} },
    operations: createOperations(),
    sessions: {
      keyCounter: 0,
      hasDeparted: false,
      isFrozen: false,
      discarded: new Set(),
      isDeparting: false,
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

export function isCountedOpen(context: SessionContext, id: string): boolean {
  return (
    context.state.session?.schemaId === id || (context.state.isLoading && id === context.firstId)
  );
}

/** Counted since the running operation was asked for. */
export function hasWorked(context: SessionContext): boolean {
  return context.operations.hasPressedControl || context.operations.hasEditedSince();
}

/** The open one stays in the list while it is open, though lost. */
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
    isLoading: initial.manifest.schemas.length > 0,
    isBusy: false,
    notice: null,
    sheetAside: null,
    leaveQuestion: null,
    removed: new Set(),
    returned: [],
    hushed: null,
    isClosing: false,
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
    isPostponing: false,
    pointerHeld: Promise.resolve(),
    hasEditedSince: () => false,
    hasPressedControl: false,
    openHolders: new Set(),
    confirmed: [],
    isFollowing: false,
    isUnasked: false,
    pressesAtCreate: 0,
  };
}
