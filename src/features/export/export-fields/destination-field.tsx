import type { KeyboardEvent } from 'react';
import type { ExportDestinationProps } from '@/common/types/features/export/export-dialog';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import { labelClass } from './label-class';

export function DestinationField({
  folder,
  isWithheld,
  warningId,
  isBusy,
  buttonRef,
  onChoose,
}: ExportDestinationProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1.5">
      <span className={labelClass}>{t('export.destination')}</span>
      <div data-testid="export-destination-row" className="flex items-center justify-between gap-2">
        <span data-testid="export-folder" className="min-w-0 font-mono text-mono break-all">
          {isWithheld ? null : folder}
        </span>
        <Button
          ref={buttonRef}
          className="shrink-0"
          disabled={isBusy}
          aria-describedby={isWithheld ? warningId : undefined}
          onKeyDown={ignoreRepeat}
          onClick={onChoose}
          data-testid="export-choose-folder"
        >
          {t('export.chooseFolder')}
        </Button>
      </div>
      {isWithheld && (
        <div id={warningId} data-testid="export-foreign-warning">
          <Notice view="inline" tone="warning">
            {t('export.foreignProject')}
          </Notice>
        </div>
      )}
    </div>
  );
}

// The key still held down after it pressed Export must not press the button that takes the focus.
function ignoreRepeat(event: KeyboardEvent): void {
  if (event.repeat && (event.key === KEYBOARD_KEY.enter || event.key === KEYBOARD_KEY.space)) {
    event.preventDefault();
  }
}
