import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { ChosenWayOut } from '@/common/types/features/editor/session/project-session';
import type {
  AnsweredDeparture,
  DepartureStep,
  LeaveReply,
  SessionDeparture,
} from '@/common/types/features/editor/session/session-departure';
import type { Persistence } from '@/common/types/editor/persistence';
import { LEAVE_ANSWER } from '@/common/constants/features/editor/leave-answer';
import { callOff, stopAwaiting } from '@/features/editor/session/awaited-schema';
import { askLeave, hasHalfSaved } from '@/features/editor/session/leave-question';
import { unsavedNoticeOf } from '@/features/editor/session/open-session/make-session';
import { attempt } from '@/features/editor/session/operations';
import { tellRefusalSince } from '@/features/editor/session/pending-reversal';
import { setState } from '@/features/editor/session/session-context';
import {
  discardThen,
  waitForGesture,
  saveUnsaved,
  waitUntilSettled,
  markOpening,
  stopDeparting,
  whileDeparting,
} from './steps';

/** `failure`: why the changes are not written. */
export function askBeforeLeaving<Result>(
  context: SessionContext,
  departure: SessionDeparture<Result>,
  failure: Persistence['failure'],
): void {
  const { failureCount } = context.operations;

  askLeave(context, failure, (answer) => takeReply(context, { departure, answer, failureCount }));
}

function takeReply<Result>(context: SessionContext, reply: LeaveReply<Result>): void {
  const { operations, awaited } = context;

  if (reply.answer === LEAVE_ANSWER.cancel) {
    // The way out chosen after the one asked about goes with it
    operations.postponed = null;
    awaited.heading = null;
    stopAwaiting(context);
    reply.departure.resolve(null);

    return;
  }

  if (operations.isFollowing) {
    operations.answeredLater = () => carryOut(context, reply);
  } else {
    carryOut(context, reply);
  }
}

function carryOut<Result>(context: SessionContext, reply: LeaveReply<Result>): void {
  const { operations } = context;
  const { departure, answer } = reply;
  const { postpones } = departure;
  const way = takeWayOut(context, departure, reply.failureCount);
  const isStopped =
    !postpones && (operations.failureCount !== way.failureCount || way.isCalledOff?.() === true);

  // The changes are given up only for the way out they were given up for
  if (isStopped && answer === LEAVE_ANSWER.discard) {
    departure.resolve(null);

    return;
  }

  // Asked again, with the reason, when half of a linked step is on disk: the way out stays closed
  // and the screen has no other notice for it
  let isAskedAgain = false;
  const askAgain = () => {
    isAskedAgain = true;
    askBeforeLeaving(context, departure, context.state.session?.persistence.failure ?? null);

    return null;
  };

  const said = context.state.notice;
  const answered: AnsweredDeparture = { way, answer, isStopped, askAgain };

  void attempt(context, () => whileDeparting(context, () => runAnswer<Result>(context, answered)), {
    postpones,
  }).then((done) => {
    if (!isAskedAgain) {
      departure.resolve(done);
    }
  }, departure.reject);

  // What failed stays said: nothing new was chosen
  if (isStopped) {
    setState(context, { notice: said });
  }
}

/** The one asked about, or the one chosen since. */
function takeWayOut<Result>(
  context: SessionContext,
  { go, to, isCalledOff, postpones }: SessionDeparture<Result>,
  failureCount: number,
): ChosenWayOut {
  const { operations } = context;
  let way: ChosenWayOut = { go, to, isCalledOff, failureCount };

  // A creation is confirmed itself: no way out takes its place, and no failure stops it
  if (!postpones) {
    // One that was called off does not take the place of the one asked about
    if (!operations.postponed?.isCalledOff?.()) {
      way = operations.postponed ?? way;
    }

    operations.postponed = null;
  }

  return way;
}

async function runAnswer<Result>(
  context: SessionContext,
  { way, answer, isStopped, askAgain }: AnsweredDeparture,
): Promise<Result | null> {
  if (!isStopped) {
    markOpening(context, way.to);
  }

  const chosenAt = context.reversal.refusal;
  const hasWaited = await waitForGesture(context);
  const goOn = way.go as DepartureStep<Result>;

  if (answer === LEAVE_ANSWER.discard) {
    return await discardThen(context, goOn, askAgain);
  }

  if (hasWaited) {
    if (tellRefusalSince(context, chosenAt)) {
      return stopDeparting(context, way.to);
    }

    const isSettled = await waitUntilSettled(context, context.state.session);

    if (!isSettled) {
      return stopDeparting(context, way.to);
    }
  }

  const isSaved = await saveUnsaved(context.state.session);

  if (!isSaved) {
    return keepUnsaved(context, askAgain);
  }

  return isStopped ? null : await goOn(false);
}

function keepUnsaved(context: SessionContext, askAgain: () => null): null {
  context.awaited.beingOpened = null;
  callOff(context);

  if (hasHalfSaved(context)) {
    return askAgain();
  }

  const windowOnlyPart = context.state.session?.persistence.windowOnlyPart;

  setState(context, { notice: unsavedNoticeOf(windowOnlyPart) });

  return null;
}
