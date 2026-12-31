import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type {
  LeaveAnswer,
  LeaveQuestion,
} from '@/common/types/features/editor/session/project-session';
import type { Persistence } from '@/common/types/editor/persistence';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { LEAVE_ANSWER } from '@/common/constants/features/editor/leave-answer';
import { ProjectOpError } from '@/features/editor/screen/errors';
import { setState } from './session-context';

/**
 * The session must not be discarded then. Not when the folder holds another project by the last
 * failure: nothing there is left to keep.
 */
export function hasHalfSaved(context: SessionContext): boolean {
  const current = context.state.session;

  if (current === null || context.sessions.discarded.has(current.key)) {
    return false;
  }

  const failure = current.persistence.lastError;
  const isForeign =
    failure instanceof ProjectOpError &&
    failure.projectError.code === PROJECT_ERROR.projectMismatch;

  return !isForeign && current.store.getState().hasHalfSavedLink;
}

export function askLeave(
  context: SessionContext,
  failure: Persistence['failure'],
  answered: (answer: LeaveAnswer) => void,
): void {
  const persistence = context.state.session?.persistence;

  context.question.onAnswer = answered;
  setState(context, { leaveQuestion: questionWith(context, failure) });

  // A save may run under the question (Ctrl+S, the timer): its end changes what the question says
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

  // Not only a hidden button: a programmatic `discard` must not drop the session either. With the
  // button shown, the disk is looked at after the save under way (`discardThen`).
  if (answer === LEAVE_ANSWER.discard && context.state.leaveQuestion?.hasHalfSavedLink === true) {
    return;
  }

  question.unwatchSaves();
  question.onAnswer = null;
  setState(context, { leaveQuestion: null });
  answered(answer);
}

// The name of the list, else that of the document: the schema may be gone from the project
function openSchemaName(context: SessionContext): string {
  const current = context.state.session;
  const entry = context.state.project.manifest.schemas.find(
    (schema) => schema.id === current?.schemaId,
  );

  return entry?.name ?? current?.store.getState().schema.name ?? '';
}

function questionWith(context: SessionContext, failure: Persistence['failure']): LeaveQuestion {
  const question: LeaveQuestion = {
    name: openSchemaName(context),
    error: failure?.error ?? null,
  };

  if (hasHalfSaved(context)) {
    question.hasHalfSavedLink = true;
  }

  if (failure?.isContractsOnly) {
    question.hasRefusedContracts = true;
  }

  const windowOnlyPart = context.state.session?.persistence.windowOnlyPart;

  if (windowOnlyPart) {
    question.windowOnlyPart = windowOnlyPart;
  }

  return question;
}
