import { LOAD_STATUS } from '../../../common/constants/features/load-status';
import type { ProjectsFooterProps } from '../../../common/types/features/projects/projects-screen';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { alertClass } from '../styles';

/** The projects folder under the list, and the way to change it. */
export function ProjectsFooter({
  listStatus,
  folderFailed,
  projectsRoot,
  onChangeFolder,
}: ProjectsFooterProps) {
  const { t } = useTranslation();

  if (listStatus === LOAD_STATUS.loading) {
    return null;
  }

  return (
    <footer className="flex flex-col gap-2 border-t border-border pt-4">
      {listStatus === LOAD_STATUS.failed ? (
        <p role="alert" className={alertClass}>
          {t('errors.folderUnavailable', { path: projectsRoot })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-caption text-muted">{t('projects.folder')}</span>
          <span
            className="truncate font-mono text-mono"
            data-testid="projects-root"
            title={projectsRoot}
          >
            {projectsRoot}
          </span>
        </div>
        <Button onClick={onChangeFolder}>{t('common.changeFolder')}</Button>
      </div>
      <p className="text-caption text-muted" data-testid="projects-folder-note">
        {t('projects.folderNote')}
      </p>
      {folderFailed ? (
        <p role="alert" className={alertClass}>
          {t('common.changeFolderFailed')}
        </p>
      ) : null}
    </footer>
  );
}
