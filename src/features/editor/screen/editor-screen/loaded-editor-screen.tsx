import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import type { LoadedEditorScreenProps } from '@/common/types/features/editor/screen/editor-screen';
import { NO_SESSION_KIND } from '@/common/constants/features/editor/no-session-kind';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { useTranslation } from '@/i18n';
import { useAppContext } from '@/features/app-context';
import { TopBar } from '@/features/editor/top-bar';
import { AlertBar } from '@/features/editor/screen/alert-bar';
import { EditorLayout } from '@/features/editor/screen/editor-layout';
import { noticeText } from '@/features/editor/screen/errors';
import { LostSchemaBar, NoticeBar, ProjectBars } from '@/features/editor/screen/frame-alerts';
import { LeaveDialog } from '@/features/editor/screen/leave-dialog';
import { NoSession } from '@/features/editor/screen/no-session';
import { useSavedApart } from '@/features/editor/screen/saved-apart-host';
import { SessionView } from '@/features/editor/screen/session-view';
import { useEditorSession } from '@/features/editor/screen/use-editor-session';

function noSessionKind(isLoading: boolean, schemaCount: number) {
  if (isLoading) {
    return NO_SESSION_KIND.loading;
  }

  if (schemaCount === 0) {
    return NO_SESSION_KIND.empty;
  }

  return NO_SESSION_KIND.noneOpen;
}

export function LoadedEditorScreen({ project: initial, onBack }: LoadedEditorScreenProps) {
  const { t } = useTranslation();
  const { storage, settings, updateSettings, setUnsavedWork, openSettings } = useAppContext();

  // Read by the persistence when it decides; set at once on a toggle, before the settings
  // re-render.
  const autosave = useRef(settings.autosave);

  useEffect(() => {
    autosave.current = settings.autosave;
  }, [settings.autosave]);

  const isAutosaveOn = useCallback(() => autosave.current, []);

  const model = useEditorSession({ storage, initial, isAutosaveOn, onLeave: onBack });
  const { session, report, sheetAside, closeSheetAside, unsavedWork } = model;

  // The guard of the window flushes by itself: unmounting the screen only disposes the persistence.
  useEffect(() => {
    setUnsavedWork(unsavedWork);

    return () => setUnsavedWork(null);
  }, [setUnsavedWork, unsavedWork]);

  const persistence = session?.persistence;
  const apart = useSavedApart(model);

  const toggleAutosave = useCallback(async () => {
    const isNextOn = !autosave.current;

    autosave.current = isNextOn;
    const saving = updateSettings({ autosave: isNextOn });

    if (isNextOn) {
      void persistence?.flush();
    }

    const saved = await saving;

    if (!saved.ok) {
      report({ kind: NOTICE_KIND.settings });
    }
  }, [updateSettings, persistence, report]);

  function handleToggleAutosave() {
    void toggleAutosave();
  }

  const withLost = (screen: ReactNode) => (
    <LostSchemaBar value={apart.bar}>
      {screen}
      {apart.window}
    </LostSchemaBar>
  );

  // Yellow without a schema too; the other notices stay red here
  const kept = model.notice?.kind === NOTICE_KIND.deletedFileKept ? model.notice : null;

  // One `SessionView` with a schema open and without one: its left column stays the same
  const schemas = model.project.manifest.schemas;

  return withLost(
    <>
      <SessionView
        model={model}
        session={session}
        isAutosaveOn={settings.autosave}
        onToggleAutosave={handleToggleAutosave}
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
                {sheetAside ? <NoticeBar notice={sheetAside} onDismiss={closeSheetAside} /> : null}
                {kept ? <NoticeBar notice={kept} onDismiss={() => report(null)} /> : null}
              </ProjectBars>
              {model.notice && !kept ? (
                <AlertBar message={noticeText(t, model.notice)} onDismiss={() => report(null)} />
              ) : null}
            </>
          }
          center={
            <NoSession
              kind={noSessionKind(model.isLoading, schemas.length)}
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
