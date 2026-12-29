import type { SessionContext } from '@/common/types/features/editor/session-context';
import type { ChosenWayOut } from '@/common/types/features/editor/project-session';
import type {
  AnsweredDeparture,
  DepartureStep,
  LeaveReply,
  SessionDeparture,
} from '@/common/types/features/editor/session-departure';
import type { Persistence } from '@/common/types/editor/persistence';
import { LEAVE_ANSWER } from '@/common/constants/features/leave-answer';
import { NOTICE_KIND } from '@/common/constants/features/notice-kind';
import { callOff, stopAwaiting } from '@/features/editor/session/awaited-schema';
import { askLeave, halfSaved } from '@/features/editor/session/leave-question';
import { attempt } from '@/features/editor/session/operations';
import { refusedSince } from '@/features/editor/session/pending-reversal';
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

/** Asks what happens to the unsaved changes; `failure`: why they are not written. */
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
    // the way out chosen after the one asked about goes with it (G-25)
    operations.postponed = null;
    awaited.heading = null;
    stopAwaiting(context);
    reply.departure.resolve(null);

    return;
  }

  if (operations.following) {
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
    !postpones && (operations.failureCount !== way.failureCount || way.off?.() === true);

  // the changes are given up only for the way out they were given up for
  if (isStopped && answer === LEAVE_ANSWER.discard) {
    departure.resolve(null);

    return;
  }

  // The same question once more, with the reason of the failure, when half of a linked step is
  // on disk: the way out stays closed and the screen has no other notice for it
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

  // what failed stays said: nothing new was chosen
  if (isStopped) {
    setState(context, { notice: said });
  }
}

/** The way out that the answer is for: the one asked about, or the one chosen since. */
function takeWayOut<Result>(
  context: SessionContext,
  { go, to, off, postpones }: SessionDeparture<Result>,
  failureCount: number,
): ChosenWayOut {
  const { operations } = context;
  let way: ChosenWayOut = { go, to, off, failureCount };

  // a creation is confirmed itself: no way out takes its place, and no failure stops it
  if (!postpones) {
    // one that was called off does not take the place of the one asked about (FR-10)
    if (!operations.postponed?.off?.()) {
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
    if (refusedSince(context, chosenAt)) {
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

/** The write before the way out failed: the schema stays, and that is told or asked. */
function keepUnsaved(context: SessionContext, askAgain: () => null): null {
  context.awaited.beingOpened = null;
  callOff(context);

  if (halfSaved(context)) {
    return askAgain();
  }

  setState(context, { notice: { kind: NOTICE_KIND.unsaved } });

  return null;
}
