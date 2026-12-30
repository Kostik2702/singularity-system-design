import type { TFunction } from 'i18next';
import type { NoSessionProps } from '@/common/types/features/editor/screen/no-session';
import { NO_SESSION_TARGET } from '@/common/constants/features/editor/no-session-target';
import { NO_SESSION_KIND } from '@/common/constants/features/editor/no-session-kind';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';

function emptyProjectContent(t: TFunction, onCreateFirst: NoSessionProps['onCreateFirst']) {
  return (
    <>
      <h2 className="text-title text-text">{t('editor.screen.emptyTitle')}</h2>
      <p className="text-body text-muted">{t('editor.screen.emptyHint')}</p>
      <Button variant="primary" data-testid="create-first-schema" onClick={onCreateFirst}>
        {t('editor.screen.createFirst')}
      </Button>
    </>
  );
}

export function NoSession({
  kind,
  target = NO_SESSION_TARGET.schema,
  onCreateFirst,
  onBack,
}: NoSessionProps) {
  const { t } = useTranslation();
  const loadingKey =
    target === NO_SESSION_TARGET.project ? 'editor.screen.loadingProject' : 'editor.screen.loading';

  return (
    <div
      data-testid="editor-no-sheet"
      data-kind={kind}
      className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
    >
      {kind === NO_SESSION_KIND.loading ? (
        <p role="status" className="text-body text-muted">
          {t(loadingKey)}
        </p>
      ) : null}
      {kind === NO_SESSION_KIND.empty ? emptyProjectContent(t, onCreateFirst) : null}
      {kind === NO_SESSION_KIND.noneOpen ? (
        <p className="text-body text-muted">{t('editor.screen.noneOpen')}</p>
      ) : null}
      <Button variant="quiet" data-testid="no-session-back" onClick={onBack}>
        {t('common.backToProjects')}
      </Button>
    </div>
  );
}
