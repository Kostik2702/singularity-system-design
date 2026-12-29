import type { CreateProjectMessagesProps } from '@/common/types/features/projects/create-project-dialog';
import { useTranslation } from '@/i18n';
import { alertClass } from '@/features/projects/styles';
import { CreationFailure } from './creation-failure';

/** What is said under the name field: the missing name, a name already taken, a failed creation. */
export function CreateProjectMessages({
  nameMissing,
  errorId,
  duplicate,
  duplicateId,
  createError,
  projectsRoot,
}: CreateProjectMessagesProps) {
  const { t } = useTranslation();

  return (
    <>
      {nameMissing ? (
        <p id={errorId} role="alert" className={alertClass}>
          {t('projects.create.nameRequired')}
        </p>
      ) : null}
      {duplicate ? (
        <p id={duplicateId} role="status" className="text-body text-muted">
          {t('projects.create.duplicate')}
        </p>
      ) : null}
      {createError ? <CreationFailure projectsRoot={projectsRoot} /> : null}
    </>
  );
}
