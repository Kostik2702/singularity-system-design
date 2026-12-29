import { useEffect, useState } from 'react';
import type { EditorScreenProps, ProjectRead } from '@/common/types/features/editor/editor-screen';
import { LOAD_STATUS } from '@/common/constants/features/load-status';
import { PROJECT_ERROR_PHASE } from '@/common/constants/features/project-error-phase';
import { useTranslation } from '@/i18n';
import { openProject } from '@/storage/projects';
import { projectErrorText, useAppContext, useHeldKeyGuard } from '@/features/app-context';
import { TopBar } from '@/features/editor/top-bar';
import { AlertBar } from '@/features/editor/screen/alert-bar';
import { EditorLayout } from '@/features/editor/screen/editor-layout';
import { SharedFilesProvider } from '@/features/editor/screen/frame-alerts';
import { NoSession } from '@/features/editor/screen/no-session';
import { LoadedEditorScreen } from './loaded-editor-screen';

/** Opens the project from the disk on every mount: the schema list changes inside this screen. */
export function EditorScreen({ dir, onBack }: EditorScreenProps) {
  const { t } = useTranslation();
  const { storage, openSettings } = useAppContext();
  const [read, setRead] = useState<ProjectRead>({ status: LOAD_STATUS.loading });

  // the whole screen, its windows and lists: a held key acts only where it was pressed
  useHeldKeyGuard();

  useEffect(() => {
    let isCancelled = false;

    void openProject(storage, dir).then((result) => {
      if (isCancelled) {
        return;
      }

      setRead(
        result.ok
          ? { status: LOAD_STATUS.ready, project: result.value, shared: result.shared }
          : { status: LOAD_STATUS.failed, error: result.error },
      );
    });

    return () => {
      isCancelled = true;
    };
  }, [storage, dir]);

  if (read.status === LOAD_STATUS.ready) {
    return (
      <SharedFilesProvider initial={read.shared}>
        <LoadedEditorScreen project={read.project} onBack={onBack} />
      </SharedFilesProvider>
    );
  }

  return (
    <EditorLayout
      top={<TopBar projectName="" onOpenSettings={openSettings} onBack={onBack} />}
      alerts={
        read.status === LOAD_STATUS.failed ? (
          <AlertBar message={projectErrorText(t, read.error, PROJECT_ERROR_PHASE.read)} />
        ) : null
      }
      center={<NoSession kind={read.status} target="project" onBack={onBack} />}
    />
  );
}
