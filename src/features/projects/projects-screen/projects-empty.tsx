import type { ProjectsEmptyProps } from '@/common/types/features/projects/projects-screen';
import { useTranslation } from '@/i18n';
import { CreateProjectButton } from '@/features/projects/create-project-dialog';

export function ProjectsEmpty({ openedBy, onOpen }: ProjectsEmptyProps) {
  const { t } = useTranslation();

  return (
    <div
      data-testid="projects-empty"
      className="flex flex-col items-center gap-3 rounded-lg border border-border bg-panel px-6 py-12 text-center"
    >
      <h2 className="text-title text-text">{t('projects.emptyTitle')}</h2>
      <p className="text-body text-muted">{t('projects.emptyHint')}</p>
      <CreateProjectButton testId="create-project-empty" openedBy={openedBy} onOpen={onOpen} />
    </div>
  );
}
