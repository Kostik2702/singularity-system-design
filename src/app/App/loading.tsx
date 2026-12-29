import { useTranslation } from '../../i18n';

export function Loading() {
  const { t } = useTranslation();

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas text-body text-muted">
      {t('app.loading')}
    </main>
  );
}
