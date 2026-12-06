import { Button } from '../../ui/components/button';
import { useTranslation } from '../../i18n';
import { useAppContext } from '../app-context';
import type { ProjectFile } from '../../model';

/** Structurally the same as the project type of src/storage/projects. */
export type OpenedProject = { dir: string; manifest: ProjectFile };

export interface ProjectsScreenProps {
  onOpen(project: OpenedProject): void;
}

const PLACEHOLDER_PROJECT: OpenedProject = {
  dir: '/projects/placeholder',
  manifest: {
    formatVersion: 1,
    id: 'prj_placeholder',
    name: 'Placeholder',
    createdAt: '1970-01-01T00:00:00.000Z',
    updatedAt: '1970-01-01T00:00:00.000Z',
    schemas: [],
  },
};

/** Placeholder: replaced by the projects-screen ticket. */
export function ProjectsScreen({ onOpen }: ProjectsScreenProps) {
  const { t } = useTranslation();
  const { openSettings } = useAppContext();
  return (
    <main className="flex min-h-screen flex-col items-start gap-4 bg-canvas p-6 text-text">
      <h1 className="text-title">{t('projects.title')}</h1>
      <Button variant="primary" onClick={() => onOpen(PLACEHOLDER_PROJECT)}>
        {t('projects.createProject')}
      </Button>
      <Button variant="quiet" onClick={openSettings}>
        {t('settings.title')}
      </Button>
    </main>
  );
}
