import type { ProjectRowProps } from '@/common/types/features/projects/project-row';
import { PROJECT_ERROR_PHASE } from '@/common/constants/features/project-error-phase';
import { DATE_STYLE } from '@/common/constants/i18n/date-style';
import { focusRing } from '@/ui/components/styles';
import { Icon } from '@/ui/components/icon';
import { formatDate, useTranslation } from '@/i18n';
import { projectErrorText } from '@/features/app-context';
import { folderName, nameKey } from '@/features/projects/same-names';
import { ProjectName } from './project-name';

const rowClass = `flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-left text-body disabled:cursor-not-allowed ${focusRing}`;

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
      <ProjectName
        name={manifest.name}
        dir={listing.dir}
        isRepeated={repeated.has(nameKey(manifest.name))}
      />
      <span className="w-20 text-muted">
        {t('projects.diagramCount', { count: manifest.schemas.length })}
      </span>
      <span className="w-48 text-muted">
        {t('projects.modified', {
          date: formatDate(manifest.updatedAt, {
            language: i18n.language,
            dateStyle: DATE_STYLE.medium,
            fallback: manifest.updatedAt,
          }),
        })}
      </span>
    </button>
  );
}
