import type { NoSessionKind } from '../../../common/types/features/editor/no-session';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';

/** The centre when there is no sheet: loading, a project that could not be read, no diagrams, or nothing chosen. */
export function NoSession({
  kind,
  target = 'schema',
  onCreateFirst,
  onBack,
}: {
  kind: NoSessionKind;
  /** What `loading` waits for: the project read from the disk, or a schema inside the open project. */
  target?: 'project' | 'schema';
  /** Only the `empty` kind has the button. */
  onCreateFirst?: () => void;
  onBack(): void;
}) {
  const { t } = useTranslation();

  return (
    <div
      data-testid="editor-no-sheet"
      data-kind={kind}
      className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
    >
      {kind === 'loading' ? (
        <p role="status" className="text-body text-muted">
          {t(target === 'project' ? 'editor.screen.loadingProject' : 'editor.screen.loading')}
        </p>
      ) : null}
      {kind === 'empty' ? (
        <>
          <h2 className="text-title text-text">{t('editor.screen.emptyTitle')}</h2>
          <p className="text-body text-muted">{t('editor.screen.emptyHint')}</p>
          <Button variant="primary" data-testid="create-first-schema" onClick={onCreateFirst}>
            {t('editor.screen.createFirst')}
          </Button>
        </>
      ) : null}
      {kind === 'none-open' ? (
        <p className="text-body text-muted">{t('editor.screen.noneOpen')}</p>
      ) : null}
      <Button variant="quiet" data-testid="no-session-back" onClick={onBack}>
        {t('common.backToProjects')}
      </Button>
    </div>
  );
}
