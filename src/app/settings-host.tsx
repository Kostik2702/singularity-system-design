import { LazyWindow } from '../features/app-context';
import type { SettingsDialogProps } from '../features/settings';
import { useTranslation } from '../i18n';

const loadWindow = () => import('../features/settings');

/** The code of the settings window comes with its first opening (SSD-920). */
export function SettingsHost(props: SettingsDialogProps) {
  const { t } = useTranslation();

  return (
    <LazyWindow {...props} title={t('settings.title')} load={loadWindow}>
      {({ SettingsDialog }) => <SettingsDialog {...props} />}
    </LazyWindow>
  );
}
