import { useRef, useState } from 'react';
import { isOverlayOpen } from '../../../../canvas';
import type {
  NewSchema,
  NewSchemaContext,
  NewSchemaOptions,
} from '../../../../common/types/features/editor/new-schema';
import { somethingBegun } from '../../screen/project-session';
import { useSchemaHolds } from './use-schema-holds';

export function useNewSchema(options: NewSchemaOptions): NewSchema {
  const { schemas, onCreate, hasHeldRow, stopRenaming, holdFirst, holdOpen } = options;
  const [isCreating, setCreating] = useState(false);
  // The rows there were when the new name was sent. A later one is not drawn while the field is there: it would
  // move the palette below under a pressed pointer (SSD-878).
  const [sentOver, setSentOver] = useState<ReadonlySet<string> | null>(null);
  // "+" pressed on a field that is about to leave opens a new one in its place
  const isLeaving = useRef(false);
  const [round, setRound] = useState(0);
  const nextAsk = useSchemaHolds({ isCreating, hasHeldRow, holdFirst, holdOpen });
  const context: NewSchemaContext = {
    schemas,
    onCreate,
    stopRenaming,
    sentOver,
    isLeaving,
    nextAsk,
    setCreating,
    setSentOver,
    setRound,
  };

  function close() {
    setCreating(false);
  }

  return {
    isCreating,
    round,
    askNext: nextAsk.askNext,
    pressPlus: (clickCount) => pressPlus(context, clickCount),
    close,
    isRowHidden: (id) => isCreating && sentOver !== null && !sentOver.has(id),
    fieldActions: {
      onSubmit: (name) => submitNewSchema(context, name),
      onCancel: close,
      onLeaving: () => {
        isLeaving.current = true;
      },
    },
  };
}

function toNextRound(round: number) {
  return round + 1;
}

function pressPlus(context: NewSchemaContext, clickCount: number) {
  somethingBegun();
  context.stopRenaming();

  if (context.sentOver !== null) {
    // the second click of a double one is not a second "+" (G-35)
    if (clickCount <= 1) {
      context.nextAsk.askNext(true);
    }

    return;
  }

  context.setCreating(true);

  if (context.isLeaving.current) {
    context.setRound(toNextRound);
  }

  context.isLeaving.current = false;
}

async function submitNewSchema(context: NewSchemaContext, name: string) {
  context.isLeaving.current = false;
  context.setSentOver(new Set(context.schemas.map((schema) => schema.id)));
  const ok = (await context.onCreate(name)) !== false;

  context.setSentOver(null);
  settleField(context, ok);

  return ok;
}

function settleField(context: NewSchemaContext, ok: boolean) {
  // not under a window: the field would lose the focus to it and write its suggested name
  const shouldOpenNext = context.nextAsk.isNextWanted.current && !isOverlayOpen();

  context.nextAsk.askNext(false);

  if (shouldOpenNext) {
    // after a failure the field that is still there stays; a closed one gives way to a new one
    context.setCreating(true);

    if (ok) {
      context.setRound(toNextRound);
    }
  } else if (ok) {
    context.setCreating(false);
  }
}
