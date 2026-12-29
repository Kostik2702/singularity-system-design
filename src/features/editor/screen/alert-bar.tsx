import { useTranslation } from '../../../i18n';
import { Notice } from '../../../ui/components/notice';

/** Полоса ошибки редактора: Notice вида bar с тоном danger. */
export function AlertBar({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  const { t } = useTranslation();

  return (
    <Notice
      view="bar"
      tone="danger"
      showIcon={false}
      onDismiss={onDismiss}
      dismissLabel={t('editor.screen.dismiss')}
    >
      {message}
    </Notice>
  );
}
