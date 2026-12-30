import type { CreateProjectMessagesProps } from '@/common/types/features/projects/create-project-dialog';
import { useTranslation } from '@/i18n';
import { alertClass } from '@/features/projects/styles';
import { CreationFailure } from './creation-failure';

export function CreateProjectMessages({
  isNameMissing,
  errorId,
  isDuplicate,
  duplicateId,
  createError,
  projectsRoot,
}: CreateProjectMessagesProps) {
  const { t } = useTranslation();

  return (
    <>
      {isNameMissing ? (
        <p id={errorId} role="alert" className={alertClass}>
          {t('projects.create.nameRequired')}
        </p>
      ) : null}
      {isDuplicate ? (
        <p id={duplicateId} role="status" className="text-body text-muted">
          {t('projects.create.duplicate')}
        </p>
      ) : null}
      {createError ? <CreationFailure projectsRoot={projectsRoot} /> : null}
    </>
  );
}
