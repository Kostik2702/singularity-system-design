import { useTranslation } from '@/i18n';
import { Notice } from '@/ui/components/notice';
import type { AlertBarProps } from '@/common/types/features/editor/screen/alert-bar';

export function AlertBar({ message, onDismiss }: AlertBarProps) {
  const { t } = useTranslation();

  return (
    <Notice
      view="bar"
      tone="danger"
      hasIcon={false}
      onDismiss={onDismiss}
      dismissLabel={t('editor.screen.dismiss')}
    >
      {message}
    </Notice>
  );
}
