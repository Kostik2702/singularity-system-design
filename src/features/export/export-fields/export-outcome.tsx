import type { ExportOutcomeProps } from '@/common/types/features/export/export-dialog';
import { useTranslation } from '@/i18n';
import { exportFailureText } from '@/features/export/export-failure';
import { ExportSuccess } from './export-success';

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
      {files !== null && <ExportSuccess files={files} folder={folder} />}
      {error !== null && (
        <p
          role="alert"
          data-testid="export-error"
          className="m-0 text-body text-danger break-words"
        >
          {exportFailureText(t, error)}
        </p>
      )}
    </>
  );
}
