import { useEffect, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Button } from '../../ui/components/button';
import { Dialog, DialogClose } from '../../ui/components/dialog';
import { focusRing } from '../../ui/components/button/button';
import { Icon } from '../../ui/components/icon';
import { IconButton } from '../../ui/components/icon-button';
import { Input } from '../../ui/components/input';
import { useTranslation } from '../../i18n';
import { createProject, listProjects } from '../../storage/projects';
import type { ProjectError, ProjectListing } from '../../storage/projects';
import { useAppContext } from '../app-context';
import type { ProjectFile } from '../../model';
import { folderName, nameKey, repeatedNameKeys, splitFolderName } from './same-names';

/** Structurally the same as the project type of src/storage/projects. */
export type OpenedProject = { dir: string; manifest: ProjectFile };

export interface ProjectsScreenProps {
  onOpen(project: OpenedProject): void;
}

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; listings: ProjectListing[] }
  | { status: 'failed'; error: ProjectError };

const alertClass = 'text-body text-danger';

/**
 * Folder name next to a repeated project name. Two-part layout: the head shrinks with an ellipsis,
 * the tail (where same-named folders differ: `-2`, `-3`) never shrinks. The text stays unaltered;
 * `whitespace-pre` keeps a space at the seam of the two parts (a folder not made by the app).
 */
function FolderName({ name }: { name: string }) {
  const { head, tail } = splitFolderName(name);
  return (
    <span
      className="flex max-w-[50%] shrink-0 font-mono text-mono text-muted"
      data-testid="project-folder"
      title={name}
    >
      {head ? (
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-pre">{head}</span>
      ) : null}
      <span className="shrink-0 whitespace-pre">{tail}</span>
    </span>
  );
}

export function ProjectsScreen({ onOpen }: ProjectsScreenProps) {
  const { t, i18n } = useTranslation();
  const { storage, projectsRoot, platform, updateSettings, openSettings } = useAppContext();
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reloads, setReloads] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState('');
  const [createError, setCreateError] = useState<ProjectError | null>(null);
  const [folderFailed, setFolderFailed] = useState(false);

  useEffect(() => {
    let current = true;
    void listProjects(storage, projectsRoot).then((result) => {
      if (!current) return;
      setList(
        result.ok
          ? { status: 'ready', listings: result.value }
          : { status: 'failed', error: result.error },
      );
    });
    return () => {
      current = false;
    };
  }, [storage, projectsRoot, reloads]);

  const formatDate = (iso: string): string => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? iso
      : new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(date);
  };

  const canCreate = name.trim() !== '';

  const handleDialogChange = (open: boolean) => {
    setDialogOpen(open);
    if (!open) {
      setName('');
      setCreateError(null);
    }
  };

  const submit = async () => {
    if (!canCreate) return;
    const result = await createProject(storage, projectsRoot, name);
    if (!result.ok) {
      setCreateError(result.error);
      return;
    }
    handleDialogChange(false);
    setReloads((n) => n + 1);
  };

  const onNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void submit();
  };

  const changeFolder = async () => {
    setFolderFailed(false);
    const picked = await platform.pickDirectory();
    if (picked === null || picked === projectsRoot) return;
    const saved = await updateSettings({ projectsRoot: picked });
    if (!saved.ok) setFolderFailed(true);
  };

  const repeated = repeatedNameKeys(
    list.status === 'ready'
      ? list.listings.flatMap((listing) => ('error' in listing ? [] : [listing.manifest.name]))
      : [],
  );

  const rowClass = `flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-left text-body disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`;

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
          <Dialog
            open={dialogOpen}
            onOpenChange={handleDialogChange}
            trigger={
              <Button
                variant="primary"
                className="h-control-md px-3.5 font-semibold"
                data-testid="create-project"
              >
                <Icon name="plus" />
                {t('projects.createProject')}
              </Button>
            }
            title={t('projects.createProject')}
            actions={
              <>
                <DialogClose asChild>
                  <Button variant="quiet">{t('common.cancel')}</Button>
                </DialogClose>
                <Button variant="primary" disabled={!canCreate} onClick={() => void submit()}>
                  {t('common.create')}
                </Button>
              </>
            }
          >
            <Input
              label={t('projects.create.name')}
              value={name}
              autoFocus
              onChange={(event) => {
                setName(event.target.value);
                setCreateError(null);
              }}
              onKeyDown={onNameKeyDown}
            />
            {createError ? (
              <p role="alert" className={alertClass}>
                {t('errors.writeFailed', { path: createError.path })}
              </p>
            ) : null}
          </Dialog>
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
                {'error' in listing ? (
                  <button type="button" disabled data-testid="project-row" className={rowClass}>
                    <Icon name="folder" className="text-accent" />
                    <span
                      className="min-w-48 flex-1 basis-48 truncate text-lead font-semibold"
                      title={listing.dir}
                    >
                      {folderName(listing.dir)}
                    </span>
                    <span className="text-danger">
                      {listing.error.code === 'newer_version'
                        ? t('projects.newerVersion')
                        : t('projects.corrupted')}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="project-row"
                    className={`${rowClass} cursor-pointer hover:text-accent-hover`}
                    onClick={() => onOpen({ dir: listing.dir, manifest: listing.manifest })}
                  >
                    <Icon name="folder" className="text-accent" />
                    {repeated.has(nameKey(listing.manifest.name)) ? (
                      <span className="flex min-w-48 flex-1 basis-48 items-baseline gap-2">
                        <span className="min-w-0 truncate text-lead font-semibold">
                          {listing.manifest.name}
                        </span>
                        <FolderName name={folderName(listing.dir)} />
                      </span>
                    ) : (
                      <span className="min-w-48 flex-1 basis-48 truncate text-lead font-semibold">
                        {listing.manifest.name}
                      </span>
                    )}
                    <span className="w-20 text-muted">
                      {t('projects.diagramCount', { count: listing.manifest.schemas.length })}
                    </span>
                    <span className="w-48 text-muted">
                      {t('projects.modified', { date: formatDate(listing.manifest.updatedAt) })}
                    </span>
                  </button>
                )}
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
            <Button onClick={() => void changeFolder()}>{t('projects.changeFolder')}</Button>
          </div>
          {folderFailed ? (
            <p role="alert" className={alertClass}>
              {t('projects.changeFolderFailed')}
            </p>
          ) : null}
        </footer>
      </main>
    </div>
  );
}
