import type {
  ProjectRowProps,
  FolderNameProps,
} from '../../common/types/features/projects/project-row';
import { PROJECT_ERROR_PHASE } from '../../common/constants/features/project-error-phase';
import { DATE_STYLE } from '../../common/constants/i18n/date-style';
import { focusRing } from '../../ui/components/styles';
import { Icon } from '../../ui/components/icon';
import { formatDate, useTranslation } from '../../i18n';
import { projectErrorText } from '../app-context';
import { folderName, nameKey, splitFolderName } from './same-names';

const rowClass = `flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-left text-body disabled:cursor-not-allowed ${focusRing}`;

/**
 * Folder name next to a repeated project name. Two-part layout: the head shrinks with an ellipsis,
 * the tail (where same-named folders differ: `-2`, `-3`) never shrinks. The text stays unaltered;
 * `whitespace-pre` keeps a space at the seam of the two parts (a folder not made by the app).
 */
function FolderName({ name }: FolderNameProps) {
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

export function ProjectRow({ listing, repeated, onOpen }: ProjectRowProps) {
  const { t, i18n } = useTranslation();

  if ('error' in listing) {
    return (
      <button
        type="button"
        disabled
        data-testid="project-row"
        className={rowClass}
        title={listing.error.path}
      >
        <Icon name="folder" className="text-accent" />
        <span className="flex min-w-48 flex-1 basis-48 flex-col gap-0.5">
          <span className="truncate text-lead font-semibold" title={folderName(listing.dir)}>
            {folderName(listing.dir)}
          </span>
          <span className="text-danger" data-testid="project-error">
            {projectErrorText(t, listing.error, PROJECT_ERROR_PHASE.list)}
          </span>
          <span
            className="truncate font-mono text-mono text-muted"
            data-testid="project-error-path"
          >
            {listing.error.path}
          </span>
        </span>
      </button>
    );
  }

  const { manifest } = listing;

  return (
    <button
      type="button"
      data-testid="project-row"
      className={`${rowClass} cursor-pointer hover:text-accent-hover`}
      onClick={() => onOpen({ dir: listing.dir, manifest })}
    >
      <Icon name="folder" className="text-accent" />
      {repeated.has(nameKey(manifest.name)) ? (
        <span className="flex min-w-48 flex-1 basis-48 items-baseline gap-2">
          <span className="min-w-0 truncate text-lead font-semibold" title={manifest.name}>
            {manifest.name}
          </span>
          <FolderName name={folderName(listing.dir)} />
        </span>
      ) : (
        <span
          className="min-w-48 flex-1 basis-48 truncate text-lead font-semibold"
          title={manifest.name}
        >
          {manifest.name}
        </span>
      )}
      <span className="w-20 text-muted">
        {t('projects.diagramCount', { count: manifest.schemas.length })}
      </span>
      <span className="w-48 text-muted">
        {t('projects.modified', {
          date: formatDate(
            manifest.updatedAt,
            i18n.language,
            DATE_STYLE.medium,
            manifest.updatedAt,
          ),
        })}
      </span>
    </button>
  );
}
