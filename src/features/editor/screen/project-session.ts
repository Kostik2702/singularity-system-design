import type {
  ProjectSession,
  ProjectSessionOptions,
} from '../../../common/types/features/editor/project-session';
import { holdFirst } from '../session/first-schema-hold';
import { addLater, takeLater, takesLater } from '../session/later-nodes';
import { answerLeave } from '../session/leave-question';
import { hush, learn, saveLost, takeReturned } from '../session/lost-schemas';
import { openFirst } from '../session/open-session';
import { holdOpen } from '../session/operations';
import { countBegun, watchPointer } from '../session/pointer';
import {
  create,
  dispose,
  leaveAt,
  removeInTurn,
  renameInTurn,
  select,
} from '../session/schema-actions';
import { addListener, createSessionContext, setState } from '../session/session-context';
import { createUnsavedWork } from '../session/unsaved-work';

export { barStands } from '../session/lost-schemas';
export { pointerIdle, pointerPressed, somethingBegun, whenReleased } from '../session/pointer';

/**
 * Holds the project and the open schema, without React. Every change of the project goes through one queue
 * (`project-write-queue.ts`), and select / create / rename / remove / leave run one at a time.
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
    select: (id) => select(context, id),
    create: (name) => create(context, name),
    rename: (id, name) => renameInTurn(context, id, name),
    remove: (id) => removeInTurn(context, id),
    leave: () => leaveAt(context, countBegun()),
    holdFirst: () => holdFirst(context),
    holdOpen: (newer) => holdOpen(context, newer),
    takesLater: () => takesLater(context),
    addLater: (node) => addLater(context, node),
    takeLater: (key) => takeLater(context, key),
    takeReturned: (id) => takeReturned(context, id),
    hush: () => hush(context),
    saveLost: () => saveLost(context),
    answerLeave: (answer) => answerLeave(context, answer),
    unsavedWork: createUnsavedWork(context),
  };
}
