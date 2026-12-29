import type { SessionContext } from '../../../common/types/features/editor/session-context';
import type {
  LeaveAnswer,
  LeaveQuestion,
} from '../../../common/types/features/editor/project-session';
import type { Persistence } from '../../../common/types/editor/persistence';
import { PROJECT_ERROR } from '../../../common/constants/storage/project-error';
import { LEAVE_ANSWER } from '../../../common/constants/features/leave-answer';
import { ProjectOpError } from '../screen/errors';
import { setState } from './session-context';

/**
 * The contracts of a linked step are on disk and the schema is not (С-27): the session must not be discarded.
 * Not when the last failure says the folder holds another project: nothing there is left to keep (SSD-799).
 */
export function halfSaved(context: SessionContext): boolean {
  const current = context.state.session;

  if (current === null || context.sessions.discarded.has(current.key)) {
    return false;
  }

  const failure = current.persistence.lastError;
  const foreign =
    failure instanceof ProjectOpError &&
    failure.projectError.code === PROJECT_ERROR.projectMismatch;

  return !foreign && current.store.getState().linkedHalfSaved;
}

export function askLeave(
  context: SessionContext,
  failure: Persistence['failure'],
  answered: (answer: LeaveAnswer) => void,
): void {
  const persistence = context.state.session?.persistence;

  context.question.onAnswer = answered;
  setState(context, { leaveQuestion: questionWith(context, failure) });
  // A save may run under the question (Ctrl+S, the timer): its end changes what the question says (FR-8)
  context.question.unwatchSaves =
    persistence?.onSaveEnd(() =>
      setState(context, { leaveQuestion: questionWith(context, persistence.failure) }),
    ) ?? (() => {});
}

export function answerLeave(context: SessionContext, answer: LeaveAnswer): void {
  const { question } = context;
  const answered = question.onAnswer;

  if (answered === null) {
    return;
  }

  // Not only a hidden button: a programmatic `discard` must not drop the session either; the question stays open.
  // With the button shown, the disk is looked at after the save under way (`discardThen`).
  if (answer === LEAVE_ANSWER.discard && context.state.leaveQuestion?.linkedHalfSaved === true) {
    return;
  }

  question.unwatchSaves();
  question.onAnswer = null;
  setState(context, { leaveQuestion: null });
  answered(answer);
}

function questionWith(context: SessionContext, failure: Persistence['failure']): LeaveQuestion {
  const current = context.state.session;
  const entry = context.state.project.manifest.schemas.find(
    (schema) => schema.id === current?.schemaId,
  );
  const question: LeaveQuestion = {
    name: entry?.name ?? current?.store.getState().schema.name ?? '',
    error: failure?.error ?? null,
  };

  if (halfSaved(context)) {
    question.linkedHalfSaved = true;
  }

  if (failure?.contracts) {
    question.contractsRefused = true;
  }

  return question;
}
