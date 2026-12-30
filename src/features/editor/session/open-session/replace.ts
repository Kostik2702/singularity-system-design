import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { Session } from '@/common/types/features/editor/session/project-session';
import type { ProjectResult } from '@/common/types/storage/projects/project';
import { setState } from '@/features/editor/session/session-context';

export function install(context: SessionContext, next: Session | null): void {
  context.state.session?.persistence.dispose();
  // One patch: an opened schema (or none left after a delete) ends the wait for the first one for
  // good. What a reversal said is about the schema left behind: not shown over another one.
  const notice = context.state.notice === context.reversal.notice ? null : context.state.notice;

  setState(context, { session: next, isLoading: false, notice });
}

/**
 * A write of `project.json` may have brought the record of the open schema back: its contracts go
 * beside it at once. `false`: not written, or the schema waits for a write.
 */
export async function bringContracts(
  context: SessionContext,
  result: ProjectResult<unknown>,
): Promise<boolean> {
  const current = context.state.session;

  if (!result.ok || current === null || !result.restored?.includes(current.schemaId)) {
    return true;
  }

  return context.sessions.discarded.has(current.key) || current.persistence.bringContracts();
}

/**
 * A save asked for meanwhile (Ctrl+S on a lost schema) ends before the open one closes. `false`:
 * refused, the edits are only in memory. After "Don't save" the error holds nothing.
 */
export async function waitForSave(
  context: SessionContext,
  isDiscarding: boolean,
): Promise<boolean> {
  const persistence = context.state.session?.persistence;
  const underWay = persistence?.underWay() ?? null;

  if (underWay !== null) {
    await underWay;
  }

  return isDiscarding || (persistence?.lastError ?? null) === null;
}
