import type { ErrorPanelProps } from '../../common/types/app/screen-boundary';
import { Button } from '../../ui/components/button';
import { useTranslation } from '../../i18n';

/** With `onBack` a screen failed (the app runs, go back); without it the app itself did not start. */
export function ErrorPanel({ onRetry, onBack }: ErrorPanelProps) {
  const { t } = useTranslation();

  return (
    <main
      role="alert"
      className="flex min-h-screen flex-col items-center justify-center gap-3 bg-canvas p-6 text-text"
    >
      <h1 className="text-title">{t('app.error.title')}</h1>
      <p className="text-body text-muted">{t(onBack ? 'app.error.hint' : 'app.error.bootHint')}</p>
      <div className="flex gap-2">
        <Button variant="primary" onClick={onRetry}>
          {t('app.error.retry')}
        </Button>
        {onBack ? <Button onClick={onBack}>{t('common.backToProjects')}</Button> : null}
      </div>
    </main>
  );
}
