import { useState } from 'react';
import type { BlockedPanelProps } from '../../../common/types/features/contracts/blocked-panel';
import { CONTRACTS_READ_FAILURE } from '../../../common/constants/editor/contracts-read-failure';
import { Button } from '../../../ui/components/button';
import { Notice } from '../../../ui/components/notice';
import { BLOCK_ACTIONS } from './block-actions';
import { blockTexts } from './block-texts';
import { StartFailure } from './start-failure';
import { StartOverDialog } from './start-over-dialog';
import { withPath } from './with-path';

export function BlockedPanel({
  block,
  schemaName,
  ownerName,
  retrying,
  startFailed,
  startRefusal,
  t,
  onRetry,
  onStartOver,
  onExit,
}: BlockedPanelProps) {
  const [isConfirmOpen, setConfirmOpen] = useState(false);
  const actions = BLOCK_ACTIONS[block.code];
  const { key, titleKey, params } = blockTexts(block, ownerName, t);
  const body = withPath(t(key, params), block.path);
  const retryText = retrying ? t('blocked.retrying') : t('blocked.retry');

  function handleRetry(): void {
    if (!retrying) {
      onRetry();
    }
  }

  function handleOpenChange(isNextOpen: boolean): void {
    if (!retrying) {
      setConfirmOpen(isNextOpen);
    }
  }

  function handleConfirm(): void {
    setConfirmOpen(false);
    void onStartOver();
  }

  return (
    <Notice
      view="panel"
      tone={block.code === CONTRACTS_READ_FAILURE.newerVersion ? 'warning' : 'danger'}
      title={
        <h2 data-focus="panel" tabIndex={-1} className="text-body font-semibold outline-none">
          {t(titleKey)}
        </h2>
      }
      actions={
        <>
          {actions.retry ? (
            <Button data-focus="retry" aria-disabled={retrying || undefined} onClick={handleRetry}>
              {retryText}
            </Button>
          ) : null}
          <StartOverDialog
            kind={actions.startOver}
            isOpen={isConfirmOpen}
            onOpenChange={handleOpenChange}
            onConfirm={handleConfirm}
            isRetrying={retrying}
            schemaName={schemaName}
            t={t}
          />
          <Button variant="quiet" onClick={onExit}>
            {t('backToSchema')}
          </Button>
        </>
      }
      className="w-full"
    >
      <div data-testid="contracts-block-text" className="flex flex-col gap-2">
        <p className="m-0">{body}</p>
        {block.code === CONTRACTS_READ_FAILURE.newerVersion ? null : (
          <p className="m-0">{t('blocked.unchanged')}</p>
        )}
        {startFailed ? <StartFailure refusal={startRefusal} path={block.path} t={t} /> : null}
      </div>
    </Notice>
  );
}
