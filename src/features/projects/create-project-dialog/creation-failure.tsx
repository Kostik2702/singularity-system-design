import type { CreationFailureProps } from '@/common/types/features/projects/create-project-dialog';
import { useTranslation } from '@/i18n';
import { alertClass } from '@/features/projects/styles';

export function CreationFailure({ projectsRoot }: CreationFailureProps) {
  const { t } = useTranslation();

  return (
    <p role="alert" className={alertClass}>
      {t('projects.createFailed')} {t('errors.folderHint')}
      <span className="mt-1 block truncate font-mono text-mono" data-testid="create-error-path">
        {t('projects.folder')}: {projectsRoot}
      </span>
    </p>
  );
}
