import { useEffect, useRef, useState } from 'react';
import type { ProjectsScreenProps } from '../../common/types/features/projects/projects-screen';
import { LOAD_STATUS } from '../../common/constants/features/load-status';
import { Button } from '../../ui/components/button';
import { IconButton } from '../../ui/components/icon-button';
import { useTranslation } from '../../i18n';
import { useAppContext } from '../app-context';
import { useChangeProjectsFolder } from '../app-context/use-change-projects-folder';
import { CreateProjectButton, CreateProjectDialog } from './create-project-dialog';
import { ProjectRow } from './project-row';
import { repeatedNameKeys } from './same-names';
import { alertClass } from './styles';
import { useProjectList } from './use-project-list';

export function ProjectsScreen({ onOpen, covered = false }: ProjectsScreenProps) {
  const { t } = useTranslation();
  const { projectsRoot, openSettings } = useAppContext();
  const { list } = useProjectList();
  const { change: changeFolder, failed: folderFailed } = useChangeProjectsFolder();

  const mainRef = useRef<HTMLElement>(null);
  const focused = useRef(false);
  const [createdBy, setCreatedBy] = useState<HTMLButtonElement | null>(null);
  const windowOpen = covered || createdBy !== null;

  const names =
    list.status === LOAD_STATUS.ready
      ? list.listings.flatMap((listing) => ('error' in listing ? [] : [listing.manifest.name]))
      : [];
  const repeated = repeatedNameKeys(names);

  // Once per visit, when the list is known, and only a focus that is nowhere: the first row you can open
  // (the project you just left is on top), else a create button. Not `body`, so the keyboard starts from
  // content. A window above the screen puts this off until it is gone, and after it the question is
  // asked again: it may have had nowhere to return the focus to.
  useEffect(() => {
    if (windowOpen) {
      focused.current = false;

      return;
    }

    if (list.status === LOAD_STATUS.loading || focused.current) {
      return;
    }

    const place = () => {
      focused.current = true;
      const active = document.activeElement;

      if (active !== null && active !== document.body) {
        return;
      }

      const main = mainRef.current;
      const target =
        main?.querySelector<HTMLElement>('[data-testid="project-row"]:not(:disabled)') ??
        main?.querySelector<HTMLElement>('[data-testid="create-project-empty"]') ??
        main?.querySelector<HTMLElement>('[data-testid="create-project"]');

      // A long list scrolled by hand stays where it is: in WebKit this also runs after a window opened by
      // a click, which gave its button no focus.
      target?.focus({ preventScroll: true });
    };

    if (document.querySelector('[role="dialog"]') === null) {
      place();

      return;
    }

    // A closing window is still here with the focus in it, and returns the focus in a zero timer of its
    // own. Two timers in a row come after that one, whichever was set first.
    let timer = setTimeout(() => {
      timer = setTimeout(place);
    });

    return () => clearTimeout(timer);
  }, [list.status, windowOpen]);

  const isEmpty = list.status === LOAD_STATUS.ready && list.listings.length === 0;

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
          <CreateProjectDialog
            existingNames={names}
            onCreated={onOpen}
            openedBy={createdBy}
            onOpenedByChange={setCreatedBy}
          />
        </div>

        {list.status === LOAD_STATUS.loading ? (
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
            <CreateProjectButton
              testId="create-project-empty"
              openedBy={createdBy}
              onOpen={setCreatedBy}
            />
          </div>
        ) : null}
        {list.status === LOAD_STATUS.ready && list.listings.length > 0 ? (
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

        {list.status !== LOAD_STATUS.loading ? (
          <footer className="flex flex-col gap-2 border-t border-border pt-4">
            {list.status === LOAD_STATUS.failed ? (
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
