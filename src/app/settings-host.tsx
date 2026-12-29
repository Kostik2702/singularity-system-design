import type { SettingsDialogProps } from '@/common/types/features/settings/settings-dialog';
import { LazyWindow } from '@/features/app-context';
import { useTranslation } from '@/i18n';

function loadWindow() {
  return import('@/features/settings');
}

/** The code of the settings window comes with its first opening (SSD-920). */
export function SettingsHost(props: SettingsDialogProps) {
  const { t } = useTranslation();

  return (
    <LazyWindow {...props} title={t('settings.title')} load={loadWindow}>
      {({ SettingsDialog }) => <SettingsDialog {...props} />}
    </LazyWindow>
  );
}
