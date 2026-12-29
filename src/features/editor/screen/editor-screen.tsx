import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '../../../i18n';
import {
  openProject,
  type Project,
  type ProjectError,
  type SharedFile,
} from '../../../storage/projects';
import { projectErrorText, useAppContext, useHeldKeyGuard } from '../../app-context';
import { TopBar } from '../top-bar';
import { AlertBar } from './alert-bar';
import { EditorLayout } from './editor-layout';
import { noticeText } from './errors';
import { LostSchemaBar, NoticeBar, ProjectBars, SharedFilesProvider } from './frame-alerts';
import { LeaveDialog } from './leave-dialog';
import { NoSession } from './no-session';
import { useSavedApart } from './saved-apart-host';
import { SessionView } from './session-view';
import { useEditorSession } from './use-editor-session';

export interface EditorScreenProps {
  /** Folder of the project to open. */
  dir: string;
  onBack(): void;
}

type ProjectRead =
  | { status: 'loading' }
  | { status: 'ready'; project: Project; shared?: readonly SharedFile[] }
  | { status: 'failed'; error: ProjectError };

/** What stands in place of a sheet: the project is busy, it has no schema yet, or none is open. */
function noSessionKind(loading: boolean, schemaCount: number) {
  if (loading) {
    return 'loading';
  }

  if (schemaCount === 0) {
    return 'empty';
  }

  return 'none-open';
}

/** Opens the project from the disk on every mount: the schema list changes inside this screen. */
export function EditorScreen({ dir, onBack }: EditorScreenProps) {
  const { t } = useTranslation();
  const { storage, openSettings } = useAppContext();
  const [read, setRead] = useState<ProjectRead>({ status: 'loading' });

  // the whole screen, its windows and lists: a held key acts only where it was pressed
  useHeldKeyGuard();

  useEffect(() => {
    let cancelled = false;

    void openProject(storage, dir).then((result) => {
      if (cancelled) {
        return;
      }

      setRead(
        result.ok
          ? { status: 'ready', project: result.value, shared: result.shared }
          : { status: 'failed', error: result.error },
      );
    });

    return () => {
      cancelled = true;
    };
  }, [storage, dir]);

  if (read.status === 'ready') {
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
        read.status === 'failed' ? (
          <AlertBar message={projectErrorText(t, read.error, 'read')} />
        ) : null
      }
      center={<NoSession kind={read.status} target="project" onBack={onBack} />}
    />
  );
}

/** Assembles the panels, the sheet, the editor core and the saving around one project. */
function LoadedEditorScreen({ project: initial, onBack }: { project: Project; onBack(): void }) {
  const { t } = useTranslation();
  const { storage, settings, updateSettings, setUnsavedWork, openSettings } = useAppContext();

  // Read by the persistence when it decides; set at once on a toggle, before the settings re-render.
  const autosave = useRef(settings.autosave);

  useEffect(() => {
    autosave.current = settings.autosave;
  }, [settings.autosave]);
  const getAutosave = useCallback(() => autosave.current, []);

  const model = useEditorSession({ storage, initial, getAutosave, onLeave: onBack });
  const { session, report, unsavedWork } = model;

  // The guard of the window flushes by itself: unmounting the screen only disposes the persistence.
  useEffect(() => {
    setUnsavedWork(unsavedWork);

    return () => setUnsavedWork(null);
  }, [setUnsavedWork, unsavedWork]);
  const persistence = session?.persistence;
  const apart = useSavedApart(model);

  const toggleAutosave = useCallback(async () => {
    const next = !autosave.current;

    autosave.current = next;
    const saved = updateSettings({ autosave: next });

    if (next) {
      void persistence?.flush();
    }

    if (!(await saved).ok) {
      report({ kind: 'settings' });
    }
  }, [updateSettings, persistence, report]);

  const withLost = (screen: ReactNode) => (
    <LostSchemaBar value={apart.bar}>
      {screen}
      {apart.window}
    </LostSchemaBar>
  );

  // yellow without a schema too; the other notices stay red here
  const kept = model.notice?.kind === 'deletedFileKept' ? model.notice : null;

  // one `SessionView` with a schema open and without one: its left column stays the same (SSD-924)
  const schemas = model.project.manifest.schemas;

  return withLost(
    <>
      <SessionView
        model={model}
        session={session}
        autosave={settings.autosave}
        onToggleAutosave={() => void toggleAutosave()}
      >
        <EditorLayout
          top={
            <TopBar
              projectName={model.project.manifest.name}
              onOpenSettings={openSettings}
              onBack={model.leave}
            />
          }
          alerts={
            <>
              <ProjectBars>
                {kept ? <NoticeBar notice={kept} onDismiss={() => report(null)} /> : null}
              </ProjectBars>
              {model.notice && !kept ? (
                <AlertBar message={noticeText(t, model.notice)} onDismiss={() => report(null)} />
              ) : null}
            </>
          }
          center={
            <NoSession
              kind={noSessionKind(model.loading, schemas.length)}
              onCreateFirst={() => model.create(t('editor.screen.firstDiagramName'))}
              onBack={model.leave}
            />
          }
        />
      </SessionView>
      <LeaveDialog question={model.leaveQuestion} onAnswer={model.answerLeave} />
    </>,
  );
}
