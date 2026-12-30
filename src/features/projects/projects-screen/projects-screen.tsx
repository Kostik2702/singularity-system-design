import { useState } from 'react';
import type { ProjectsScreenProps } from '@/common/types/features/projects/projects-screen';
import { LOAD_STATUS } from '@/common/constants/features/load-status';
import { IconButton } from '@/ui/components/icon-button';
import { useTranslation } from '@/i18n';
import { useAppContext } from '@/features/app-context';
import { useChangeProjectsFolder } from '@/features/app-context/use-change-projects-folder';
import { CreateProjectDialog } from '@/features/projects/create-project-dialog';
import { repeatedNameKeys } from '@/features/projects/same-names';
import { useListFocus } from '@/features/projects/use-list-focus';
import { useProjectList } from '@/features/projects/use-project-list';
import { ProjectsEmpty } from './projects-empty';
import { ProjectsFooter } from './projects-footer';
import { ProjectsList } from './projects-list';

export function ProjectsScreen({ onOpen, isCovered = false }: ProjectsScreenProps) {
  const { t } = useTranslation();
  const { projectsRoot, openSettings } = useAppContext();
  const { list } = useProjectList();
  const { change: changeFolder, hasFailed: hasFolderFailed } = useChangeProjectsFolder();

  const [createdBy, setCreatedBy] = useState<HTMLButtonElement | null>(null);
  const isWindowOpen = isCovered || createdBy !== null;

  const names =
    list.status === LOAD_STATUS.ready
      ? list.listings.flatMap((listing) => ('error' in listing ? [] : [listing.manifest.name]))
      : [];
  const repeated = repeatedNameKeys(names);

  const mainRef = useListFocus(list.status, isWindowOpen);

  const isEmpty = list.status === LOAD_STATUS.ready && list.listings.length === 0;

  function handleChangeFolder() {
    void changeFolder();
  }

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
        {isEmpty ? <ProjectsEmpty openedBy={createdBy} onOpen={setCreatedBy} /> : null}
        {list.status === LOAD_STATUS.ready && list.listings.length > 0 ? (
          <ProjectsList listings={list.listings} repeated={repeated} onOpen={onOpen} />
        ) : null}

        <ProjectsFooter
          listStatus={list.status}
          hasFolderFailed={hasFolderFailed}
          projectsRoot={projectsRoot}
          onChangeFolder={handleChangeFolder}
        />
      </main>
    </div>
  );
}
