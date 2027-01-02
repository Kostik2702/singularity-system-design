import type {
  ProjectSession,
  ProjectSessionOptions,
} from '@/common/types/features/editor/session/project-session';
import { holdFirst } from '@/features/editor/session/first-schema-hold';
import { addLater, takeLater, canTakeLater } from '@/features/editor/session/later-nodes';
import { answerLeave } from '@/features/editor/session/leave-question';
import { hush, learn, saveLost, takeReturned } from '@/features/editor/session/lost-schemas';
import { openFirst } from '@/features/editor/session/open-session';
import { holdOpen } from '@/features/editor/session/operations';
import { countBegun, watchPointer } from '@/features/editor/session/pointer';
import {
  create,
  dispose,
  leaveAt,
  removeInTurn,
  renameInTurn,
  select,
} from '@/features/editor/session/schema-actions';
import {
  addListener,
  createSessionContext,
  setState,
} from '@/features/editor/session/session-context';
import { createUnsavedWork } from '@/features/editor/session/unsaved-work';

export { isLostBarShown } from '@/features/editor/session/lost-schemas';
export {
  isPointerIdle,
  isPointerPressed,
  somethingBegun,
  whenReleased,
} from '@/features/editor/session/pointer';

/**
 * No React here. Every change of the project goes through one queue (`project-write-queue.ts`), and
 * select, create, rename, remove and leave run one at a time.
 */
export function createProjectSession(options: ProjectSessionOptions): ProjectSession {
  watchPointer();
  const context = createSessionContext(options, learn);

  return {
    getSnapshot: () => context.state,
    subscribe: (listener) => addListener(context, listener),
    setCallbacks: (next) => {
      context.callbacks = next;
    },
    start: () => openFirst(context),
    dispose: () => dispose(context),
    report: (notice) => setState(context, { notice }),
    closeSheetAside: () => setState(context, { sheetAside: null }),
    select: (id) => select(context, id),
    create: (name) => create(context, name),
    rename: (id, name) => renameInTurn(context, id, name),
    remove: (id) => removeInTurn(context, id),
    leave: () => leaveAt(context, countBegun()),
    holdFirst: () => holdFirst(context),
    holdOpen: (newer) => holdOpen(context, newer),
    canTakeLater: () => canTakeLater(context),
    addLater: (node) => addLater(context, node),
    takeLater: (key) => takeLater(context, key),
    takeReturned: (id) => takeReturned(context, id),
    hush: () => hush(context),
    saveLost: () => saveLost(context),
    answerLeave: (answer) => answerLeave(context, answer),
    unsavedWork: createUnsavedWork(context),
  };
}
