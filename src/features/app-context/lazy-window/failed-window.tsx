import type { KeyboardEvent } from 'react';
import { LAZY_PHASE } from '../../../common/constants/features/lazy-phase';
import { KEYBOARD_KEY } from '../../../common/constants/shared/keyboard-key';
import type { FailedWindowProps } from '../../../common/types/features/app-context/lazy-window';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Dialog } from '../../../ui/components/dialog';

/** A held Enter or space does not press a button of the window of the refusal (G-10). */
function ignoreRepeat(event: KeyboardEvent) {
  if (event.repeat && (event.key === KEYBOARD_KEY.enter || event.key === KEYBOARD_KEY.space)) {
    event.preventDefault();
  }
}

/** The window that stands there when the code does not come. */
export function FailedWindow({ title, phase, retryRef, onRetry, onDismiss }: FailedWindowProps) {
  const { t } = useTranslation();

  function handleOpenChange(next: boolean) {
    if (!next) {
      onDismiss();
    }
  }

  return (
    <Dialog
      open={phase === LAZY_PHASE.failed || phase === LAZY_PHASE.retrying}
      onOpenChange={handleOpenChange}
      title={title}
      description={<span className="text-text">{t('common.windowLoadFailed')}</span>}
      data-testid="window-failed"
      actions={
        <>
          <Button variant="quiet" onKeyDown={ignoreRepeat} onClick={onDismiss}>
            {t('common.close')}
          </Button>
          <Button
            ref={retryRef}
            variant="primary"
            aria-disabled={phase === LAZY_PHASE.retrying}
            onKeyDown={ignoreRepeat}
            onClick={onRetry}
          >
            {t('app.error.retry')}
          </Button>
        </>
      }
    />
  );
}
