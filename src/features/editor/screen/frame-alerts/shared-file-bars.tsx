import { useContext } from 'react';
import { useTranslation } from '../../../../i18n';
import { SharedFiles } from './shared-files-context';
import { WarningBar } from './warning-bar';

export function SharedFileBars() {
  const { t } = useTranslation();
  const { files, close } = useContext(SharedFiles);

  return files.map((shared) => (
    <WarningBar key={shared.file} onDismiss={() => close(shared)}>
      {t('editor.screen.alerts.sharedFile', {
        file: shared.file,
        kept: shared.kept,
        names: shared.removed.join(', '),
      })}
    </WarningBar>
  ));
}
