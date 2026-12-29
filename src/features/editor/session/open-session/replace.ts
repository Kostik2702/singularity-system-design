import type { SessionContext } from '../../../../common/types/features/editor/session-context';
import type { Session } from '../../../../common/types/features/editor/project-session';
import type { ProjectResult } from '../../../../common/types/storage/project';
import { setState } from '../session-context';

export function install(context: SessionContext, next: Session | null): void {
  context.state.session?.persistence.dispose();
  // one patch: an opened schema (or none left after a delete) ends the wait for the first one for good.
  // What a reversal said is about the schema left behind: not shown over another one.
  const notice = context.state.notice === context.reversal.notice ? null : context.state.notice;

  setState(context, { session: next, loading: false, notice });
}

/**
 * A create, rename or remove wrote `project.json` and may have brought the record of the open schema back: its loaded
 * contracts go beside it at once (FR-25, G-41). False: they are still not written, or the schema waits for a write.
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
 * A save asked for while the next schema was made or read (Ctrl+S on a lost one) ends before the open one is
 * closed. False: it was refused, and what it did not write is only in memory (SSD-946). After "Don't save"
 * (`isDiscarding`) its error holds nothing.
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
