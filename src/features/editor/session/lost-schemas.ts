import type {
  LostSchemaSets,
  SessionContext,
} from '@/common/types/features/editor/session/session-context';
import type {
  LostBarOptions,
  ProjectSessionState,
} from '@/common/types/features/editor/session/project-session';
import type {
  ProjectFailure,
  ProjectResult,
  ProjectSuccess,
} from '@/common/types/storage/projects/project';
import { setState } from './session-context';

/** `hasWritten` is that of the queue's `onAnswer`. */
export function learn(
  context: SessionContext,
  result: ProjectResult<unknown>,
  hasWritten: boolean,
): void {
  if (!result.ok) {
    learnRefusal(context, result);
  } else if (hasWritten) {
    learnWrite(context, result);
  }
}

export function learnRefusal(context: SessionContext, { error }: ProjectFailure): void {
  // A refusal only adds: the next write that passes judges every schema anew
  if (error.gone === undefined) {
    return;
  }

  const removed = new Set([...context.state.removed, ...error.gone]);

  tellLost(context, { removed, returned: context.state.returned });
}

function learnWrite(context: SessionContext, result: ProjectSuccess<unknown>): void {
  const { lost } = context;
  const back = result.restored?.filter((id) => lost.unlisted.has(id) && id !== lost.savingId) ?? [];
  const returned = [...new Set([...context.state.returned, ...back])];

  lost.unlisted.clear();
  tellLost(context, { removed: new Set(result.gone), returned });
}

function tellLost(context: SessionContext, { removed, returned }: LostSchemaSets): void {
  const known = new Set(context.queue.project().manifest.schemas.map((entry) => entry.id));
  const told = returned.filter((id) => known.has(id) && !removed.has(id));

  // No change of the state while nothing was lost and nothing is to be told
  setState(context, {
    removed: removed.size + context.state.removed.size > 0 ? removed : context.state.removed,
    returned: told.length + context.state.returned.length > 0 ? told : context.state.returned,
  });
  settleLost(context, context.state.removed);
}

export function settleLost(context: SessionContext, removed: ReadonlySet<string>): void {
  const { lost } = context;

  if (lost.savingId !== null && !removed.has(lost.savingId)) {
    lost.savingId = null;
  }

  if (context.state.hushed !== null && !removed.has(context.state.hushed)) {
    setState(context, { hushed: null });
  }
}

/** With autosave on and unsaved edits there is no bar: the write brings the window. */
export function isLostBarShown(
  { removed, hushed, session }: ProjectSessionState,
  { isAutosaveOn }: LostBarOptions,
): boolean {
  if (session === null || !removed.has(session.schemaId) || hushed === session.schemaId) {
    return false;
  }

  const { hasUnsavedSchema, hasUnsavedContracts } = session.store.getState();

  return !(isAutosaveOn && (hasUnsavedSchema || hasUnsavedContracts));
}

export function takeReturned(context: SessionContext, id: string): void {
  if (context.state.returned.includes(id)) {
    setState(context, { returned: context.state.returned.filter((other) => other !== id) });
  }
}

export function hush(context: SessionContext): void {
  setState(context, { hushed: context.state.session?.schemaId ?? null });
}

export function saveLost(context: SessionContext): void {
  context.lost.savingId = context.state.session?.schemaId ?? null;
  void context.state.session?.persistence.save();
}
