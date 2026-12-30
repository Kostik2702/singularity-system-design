import { useId } from 'react';
import type { ExportDialogProps } from '@/common/types/features/export/export-dialog';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { useAppContext } from '@/features/app-context';
import { DestinationField, ExportOutcome, FormatField, ScopeField } from './export-fields';
import { useExportActions } from './use-export-actions';
import { useExportFolder } from './use-export-folder';
import { useExportState } from './use-export-state';

export function ExportDialog(props: ExportDialogProps) {
  const { open, project } = props;
  const { t, i18n } = useTranslation();
  // Taken at render, like `labels`: by the click the interface may speak another language already.
  const language = i18n.language;
  const app = useAppContext();
  const state = useExportState(app.settings.exportFolders?.[project.dir]);
  const { scope, format, isBusy, files } = state;
  const destination = useExportFolder({
    open,
    project,
    storage: app.storage,
    chosen: state.chosen,
  });
  const { folder, isWithheld } = destination;
  // Taken here, not in the field: the ids of the window stay in the order they were.
  const warningId = useId();
  const { chooseButton, chooseFolder, run, dismiss } = useExportActions({
    props,
    app,
    language,
    state,
    destination,
  });

  function handleOpenChange(isOpen: boolean) {
    if (!isOpen && !isBusy) {
      dismiss();
    }
  }

  function handleRun() {
    void run();
  }

  function handleChoose() {
    void chooseFolder();
  }

  return (
    <Dialog
      open={open}
      size="lg"
      data-testid="export-panel"
      onOpenChange={handleOpenChange}
      title={t('export.title')}
      actions={
        <>
          <Button
            variant={files === null ? 'quiet' : 'primary'}
            disabled={isBusy}
            onClick={dismiss}
            data-testid="export-cancel"
          >
            {files === null ? t('common.cancel') : t('common.done')}
          </Button>
          <Button
            variant={files === null ? 'primary' : 'default'}
            disabled={isBusy || isWithheld}
            onClick={handleRun}
            data-testid="export-run"
          >
            {t('export.run')}
          </Button>
        </>
      }
    >
      <div data-testid="export-dialog" className="flex flex-col gap-5">
        <ScopeField value={scope} disabled={isBusy} onChange={state.setScope} />
        <FormatField value={format} disabled={isBusy} onChange={state.setFormat} />
        <DestinationField
          folder={folder}
          isWithheld={isWithheld}
          warningId={warningId}
          isBusy={isBusy}
          buttonRef={chooseButton}
          onChoose={handleChoose}
        />
        <ExportOutcome
          hasUnsavedChanges={state.hasUnsavedChanges}
          files={files}
          folder={folder}
          error={state.error}
        />
      </div>
    </Dialog>
  );
}
