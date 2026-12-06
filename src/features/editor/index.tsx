import { Button } from '../../ui/components/button';
import { useTranslation } from '../../i18n';
import { useAppContext } from '../app-context';
import type { ProjectFile } from '../../model';

/** Structurally the same as the project type of src/storage/projects. */
export type EditorProject = { dir: string; manifest: ProjectFile };

export interface EditorScreenProps {
  project: EditorProject;
  onBack(): void;
}

/** Placeholder: replaced by the editor-screen ticket. */
export function EditorScreen({ project, onBack }: EditorScreenProps) {
  const { t } = useTranslation();
  const { openSettings } = useAppContext();
  return (
    <main className="flex min-h-screen flex-col items-start gap-4 bg-canvas p-6 text-text">
      <h1 className="text-title">{project.manifest.name}</h1>
      <Button onClick={onBack}>{t('editor.topBar.backToProjects')}</Button>
      <Button variant="quiet" onClick={openSettings}>
        {t('settings.title')}
      </Button>
    </main>
  );
}
