import type { SessionContext } from '../../../common/types/features/editor/session-context';
import type { ProjectSessionState } from '../../../common/types/features/editor/project-session';
import type { ProjectResult } from '../../../common/types/storage/project';
import { setState } from './session-context';

/** Takes in what an answer of the storage says of lost schemas; `wrote`: see `onAnswer` of the queue. */
export function learn(
  context: SessionContext,
  result: ProjectResult<unknown>,
  wrote: boolean,
): void {
  const { lost, queue } = context;
  let removed: ReadonlySet<string>;
  let returned = context.state.returned;

  if (!result.ok) {
    // a refusal only adds: the next write that passes judges every schema anew
    if (result.error.gone === undefined) {
      return;
    }

    removed = new Set([...context.state.removed, ...result.error.gone]);
  } else if (wrote) {
    removed = new Set(result.gone);
    const back =
      result.restored?.filter((id) => lost.unlisted.has(id) && id !== lost.savingId) ?? [];

    returned = [...new Set([...returned, ...back])];
    lost.unlisted.clear();
  } else {
    return;
  }

  const known = new Set(queue.project().manifest.schemas.map((entry) => entry.id));

  returned = returned.filter((id) => known.has(id) && !removed.has(id));
  // as before while there is nothing lost and nothing to tell: no change of the state for those
  setState(context, {
    removed: removed.size + context.state.removed.size > 0 ? removed : context.state.removed,
    returned:
      returned.length + context.state.returned.length > 0 ? returned : context.state.returned,
  });
  settleLost(context, context.state.removed);
}

/** Forgets what was said about a schema that is not lost any more. */
export function settleLost(context: SessionContext, removed: ReadonlySet<string>): void {
  const { lost } = context;

  if (lost.savingId !== null && !removed.has(lost.savingId)) {
    lost.savingId = null;
  }

  if (context.state.hushed !== null && !removed.has(context.state.hushed)) {
    setState(context, { hushed: null });
  }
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
