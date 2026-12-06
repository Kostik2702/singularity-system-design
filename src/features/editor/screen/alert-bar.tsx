import { useTranslation } from '../../../i18n';
import { IconButton } from '../../../ui/components/icon-button';

/** A message inside the screen; not a design-system component, only a line on tokens. */
export function AlertBar({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex items-center gap-2 border-b border-danger bg-panel px-3 py-1.5 text-body text-danger"
    >
      <span className="min-w-0 flex-1">{message}</span>
      {onDismiss ? (
        <IconButton
          icon="close"
          size={24}
          aria-label={t('editor.screen.dismiss')}
          onClick={onDismiss}
        />
      ) : null}
    </div>
  );
}
