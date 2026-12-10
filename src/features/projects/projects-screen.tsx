import type { Project } from '../../storage/projects';
import { Button } from '../../ui/components/button';
import { IconButton } from '../../ui/components/icon-button';
import { useTranslation } from '../../i18n';
import { useAppContext } from '../app-context';
import { useChangeProjectsFolder } from '../app-context/use-change-projects-folder';
import { CreateProjectDialog } from './create-project-dialog';
import { ProjectRow } from './project-row';
import { repeatedNameKeys } from './same-names';
import { alertClass } from './styles';
import { useProjectList } from './use-project-list';

export interface ProjectsScreenProps {
  onOpen(project: Project): void;
}

export function ProjectsScreen({ onOpen }: ProjectsScreenProps) {
  const { t } = useTranslation();
  const { projectsRoot, openSettings } = useAppContext();
  const { list, reload } = useProjectList();
  const { change: changeFolder, failed: folderFailed } = useChangeProjectsFolder();

  const repeated = repeatedNameKeys(
    list.status === 'ready'
      ? list.listings.flatMap((listing) => ('error' in listing ? [] : [listing.manifest.name]))
      : [],
  );

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-text">
      <header className="flex min-h-11 items-center justify-between gap-3 border-b border-border bg-panel px-3 py-1.5">
        <span className="font-semibold">{t('projects.appName')}</span>
        <IconButton icon="settings" aria-label={t('settings.title')} onClick={openSettings} />
      </header>
      <main className="mx-auto flex w-full max-w-[880px] flex-col gap-6 px-6 py-12">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <h1 className="text-display">{t('projects.title')}</h1>
            <p className="text-lead text-muted">{t('projects.subtitle')}</p>
          </div>
          <CreateProjectDialog onCreated={reload} />
        </div>

        {list.status === 'failed' ? (
          <p role="alert" className={alertClass}>
            {t('errors.folderUnavailable', { path: projectsRoot })}
          </p>
        ) : null}
        {list.status === 'ready' && list.listings.length === 0 ? (
          <p className="text-body text-muted">{t('projects.empty')}</p>
        ) : null}
        {list.status === 'ready' && list.listings.length > 0 ? (
          <ul
            data-testid="projects-list"
            className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-panel"
          >
            {list.listings.map((listing) => (
              <li key={listing.dir}>
                <ProjectRow listing={listing} repeated={repeated} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        ) : null}

        <footer className="flex flex-col gap-2 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-caption text-muted">{t('projects.folder')}</span>
              <span className="truncate font-mono text-mono" data-testid="projects-root">
                {projectsRoot}
              </span>
            </div>
            <Button onClick={() => void changeFolder()}>{t('common.changeFolder')}</Button>
          </div>
          {folderFailed ? (
            <p role="alert" className={alertClass}>
              {t('common.changeFolderFailed')}
            </p>
          ) : null}
        </footer>
      </main>
    </div>
  );
}
