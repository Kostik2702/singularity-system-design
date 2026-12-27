import { useEffect, useRef } from 'react';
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
  /** A window is open above the screen: the focus is its own. */
  covered?: boolean;
}

export function ProjectsScreen({ onOpen, covered = false }: ProjectsScreenProps) {
  const { t } = useTranslation();
  const { projectsRoot, openSettings } = useAppContext();
  const { list } = useProjectList();
  const { change: changeFolder, failed: folderFailed } = useChangeProjectsFolder();

  const mainRef = useRef<HTMLElement>(null);
  const focused = useRef(false);

  const names =
    list.status === 'ready'
      ? list.listings.flatMap((listing) => ('error' in listing ? [] : [listing.manifest.name]))
      : [];
  const repeated = repeatedNameKeys(names);

  // Once per visit, when the list is known: the first row you can open (the project you just left is on
  // top), else a create button. Not `body`, so the keyboard starts from content. A window above the
  // screen puts this off until it is gone.
  useEffect(() => {
    if (list.status === 'loading' || covered || focused.current) return;
    focused.current = true;
    const main = mainRef.current;
    const target =
      main?.querySelector<HTMLElement>('[data-testid="project-row"]:not(:disabled)') ??
      main?.querySelector<HTMLElement>('[data-testid="create-project-empty"]') ??
      main?.querySelector<HTMLElement>('[data-testid="create-project"]');
    target?.focus();
  }, [list.status, covered]);

  const isEmpty = list.status === 'ready' && list.listings.length === 0;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-text">
      <header className="flex min-h-11 items-center justify-between gap-3 border-b border-border bg-panel px-3 py-1.5">
        <span className="font-semibold">{t('projects.appName')}</span>
        <IconButton icon="settings" aria-label={t('settings.title')} onClick={openSettings} />
      </header>
      <main ref={mainRef} className="mx-auto flex w-full max-w-[880px] flex-col gap-6 px-6 py-12">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <h1 className="text-display">{t('projects.title')}</h1>
            <p className="text-lead text-muted">{t('projects.subtitle')}</p>
          </div>
          <CreateProjectDialog existingNames={names} onCreated={onOpen} />
        </div>

        {list.status === 'loading' ? (
          <p role="status" className="text-body text-muted">
            {t('projects.loading')}
          </p>
        ) : null}
        {isEmpty ? (
          <div
            data-testid="projects-empty"
            className="flex flex-col items-center gap-3 rounded-lg border border-border bg-panel px-6 py-12 text-center"
          >
            <h2 className="text-title text-text">{t('projects.emptyTitle')}</h2>
            <p className="text-body text-muted">{t('projects.emptyHint')}</p>
            <CreateProjectDialog
              existingNames={names}
              onCreated={onOpen}
              triggerTestId="create-project-empty"
            />
          </div>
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

        {list.status !== 'loading' ? (
          <footer className="flex flex-col gap-2 border-t border-border pt-4">
            {list.status === 'failed' ? (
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
              <Button onClick={() => void changeFolder()}>{t('common.changeFolder')}</Button>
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
        ) : null}
      </main>
    </div>
  );
}
