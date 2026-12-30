import type { ReactNode } from 'react';
import type {
  ContractsFrameParts,
  ContractsRetryContext,
  ContractsScreenFullProps,
} from '@/common/types/features/contracts/contracts-screen';
import { useDraftFlushTriggers } from '@/features/contracts/edit/draft-flush';
import {
  useBlock,
  useContractsSlice,
  usePhaseKind,
  useSchemaName,
} from '@/features/contracts/slice';
import { useAnnouncer } from '@/features/contracts/use-announcer';
import { useEditActions } from '@/features/contracts/edit/use-edit-actions';
import { useTranslate } from '@/features/contracts/use-t';
import { bodyOf } from './screen-body';
import { contentOf } from './screen-content';
import { screenContextOf } from './screen-context';
import { statusOf } from './screen-status';
import { trailOf } from './trail';
import { useRetryState } from './use-retry';
import { useScreenEffects } from './use-screen-effects';
import { useScreenView } from './use-screen-view';
import { useAnnouncementFocus, useViewFocus } from './use-view-focus';

export function LoadedScreen(props: ContractsScreenFullProps): ReactNode {
  const { store, selection, onExit, schemaNameOf, renderFrame, isHistoryHeld } = props;
  const t = useTranslate();
  const slice = useContractsSlice(store, selection);
  const phase = usePhaseKind(store);
  const block = useBlock(store);
  // The project record names the open schema, as in the top bar:
  // a rename does not change the document.
  const documentName = useSchemaName(store);
  const schemaName = schemaNameOf?.(store.getState().schema.id) ?? documentName;
  const announcer = useAnnouncer();

  useDraftFlushTriggers();
  const edit = useEditActions({
    store,
    slice,
    t,
    announce: announcer.announce,
    isHistoryHeld,
  });
  const view = useScreenView({ slice, selection, phase });
  const retry = useRetryState(phase, block);
  const focus = useViewFocus(phase);
  const { onSelectionChange } = props;
  const screen = screenContextOf({
    t,
    slice,
    phase,
    edit,
    view,
    focus,
    onExit,
    onSelectionChange,
  });
  const { retryFrom } = retry;

  useScreenEffects({ screen, store, block, retryFrom, announcer, said: props.step });
  const onFocusLost = useAnnouncementFocus(screen);
  const retryContext: ContractsRetryContext = {
    t,
    block,
    retry,
    announce: announcer.announce,
    requestFocus: focus.requestFocus,
    onRetry: props.onRetry,
    onStartOver: props.onStartOver,
  };
  const body = bodyOf({ screen, retryContext, schemaName, schemaNameOf });
  const parts: ContractsFrameParts = {
    trail: trailOf(screen, schemaName),
    level: view.level,
    content: contentOf({ screen, body }),
    status: statusOf({ announcer, store, onStep: props.onStep, onFocusLost }),
  };

  return renderFrame(parts);
}
