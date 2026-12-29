import type { KeyboardEvent } from 'react';
import type {
  ExportDestinationProps,
  ExportFormatProps,
  ExportOutcomeProps,
  ExportScopeProps,
  ExportSuccessProps,
} from '../../common/types/features/export/export-dialog';
import type { ExportFormat, ExportScope } from '../../common/types/features/export/export-files';
import { EXPORT_SCOPE } from '../../common/constants/features/export-scope';
import { EXPORT_FORMAT } from '../../common/constants/features/export-format';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import { useTranslation } from '../../i18n';
import { Button } from '../../ui/components/button';
import { Icon } from '../../ui/components/icon';
import { Notice } from '../../ui/components/notice';
import { RadioCard } from '../../ui/components/radio-card';
import { SegmentedControl } from '../../ui/components/segmented';
import { exportFailureText } from './export-failure';

const SCOPES: ExportScope[] = [EXPORT_SCOPE.currentDiagram, EXPORT_SCOPE.wholeProject];
const FORMATS: ExportFormat[] = [EXPORT_FORMAT.markdown, EXPORT_FORMAT.png, EXPORT_FORMAT.svg];

const labelClass = 'text-caption text-muted';

export function ScopeField({ value, disabled, onChange }: ExportScopeProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1.5">
      <span id="export-scope-label" className={labelClass}>
        {t('export.scope.title')}
      </span>
      <SegmentedControl
        data-testid="export-scope"
        aria-labelledby="export-scope-label"
        className="self-start"
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        options={SCOPES.map((scope) => ({ value: scope, label: t(`export.scope.${scope}`) }))}
      />
    </div>
  );
}

export function FormatField({ value, disabled, onChange }: ExportFormatProps) {
  const { t } = useTranslation();

  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
      <legend className={`${labelClass} mb-1.5 p-0`}>{t('export.format.title')}</legend>
      <RadioCard
        aria-label={t('export.format.title')}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        options={FORMATS.map((format) => ({
          value: format,
          title: t(`export.format.${format}.title`),
          description: t(`export.format.${format}.hint`),
          'data-testid': `export-format-${format}`,
        }))}
      />
    </fieldset>
  );
}

/** The folder, the button that picks another one and the warning of a foreign project. */
export function DestinationField({
  folder,
  withheld,
  warningId,
  busy,
  buttonRef,
  onChoose,
}: ExportDestinationProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1.5">
      <span className={labelClass}>{t('export.destination')}</span>
      <div data-testid="export-destination-row" className="flex items-center justify-between gap-2">
        <span data-testid="export-folder" className="min-w-0 font-mono text-mono break-all">
          {withheld ? null : folder}
        </span>
        <Button
          ref={buttonRef}
          className="shrink-0"
          disabled={busy}
          aria-describedby={withheld ? warningId : undefined}
          onKeyDown={ignoreRepeat}
          onClick={onChoose}
          data-testid="export-choose-folder"
        >
          {t('export.chooseFolder')}
        </Button>
      </div>
      {withheld ? (
        <div id={warningId} data-testid="export-foreign-warning">
          <Notice view="inline" tone="warning">
            {t('export.foreignProject')}
          </Notice>
        </div>
      ) : null}
    </div>
  );
}

/** What the last choice and the last export came to. */
export function ExportOutcome({ unsaved, files, folder, error }: ExportOutcomeProps) {
  const { t } = useTranslation();

  return (
    <>
      {unsaved ? (
        <p data-testid="export-folder-warning" className="m-0 text-caption text-muted break-words">
          {t('export.folderNotSaved')}
        </p>
      ) : null}
      {files !== null ? <ExportSuccess files={files} folder={folder} /> : null}
      {error !== null ? (
        <p
          role="alert"
          data-testid="export-error"
          className="m-0 text-body text-danger break-words"
        >
          {exportFailureText(t, error)}
        </p>
      ) : null}
    </>
  );
}

function ExportSuccess({ files, folder }: ExportSuccessProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1.5">
      <span
        data-testid="export-success"
        className="flex items-start gap-2 text-body font-semibold text-text"
      >
        <Icon name="check" className="mt-0.5 text-success" />
        <span className="min-w-0 break-all">{t('export.result.success', { path: folder })}</span>
      </span>
      <ul data-testid="export-result" className="m-0 flex list-none flex-col gap-1 p-0">
        {files.map((path) => (
          <li key={path} data-testid="export-result-file" className="font-mono text-mono break-all">
            {path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path}
          </li>
        ))}
      </ul>
    </div>
  );
}

// The key still held down after it pressed Export must not press the button that takes the focus.
function ignoreRepeat(event: KeyboardEvent): void {
  if (event.repeat && (event.key === KEYBOARD_KEY.enter || event.key === KEYBOARD_KEY.space)) {
    event.preventDefault();
  }
}
