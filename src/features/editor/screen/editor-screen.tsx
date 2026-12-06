import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from '../../../i18n';
import type { Project } from '../../../storage/projects';
import { useAppContext } from '../../app-context';
import { AlertBar } from './alert-bar';
import { noticeText } from './errors';
import { LeftColumn } from './left-column';
import { NoSession } from './no-session';
import { SessionView } from './session-view';
import { useEditorSession } from './use-editor-session';

export interface EditorScreenProps {
  project: Project;
  onBack(): void;
}

/** Assembles the panels, the sheet, the editor core and the saving around one project. */
export function EditorScreen({ project: initial, onBack }: EditorScreenProps) {
  const { t } = useTranslation();
  const { storage, settings, updateSettings, setUnsavedWork } = useAppContext();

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

  const toggleAutosave = useCallback(async () => {
    const next = !autosave.current;
    autosave.current = next;
    const saved = updateSettings({ autosave: next });
    if (next) void persistence?.flush();
    if (!(await saved).ok) report({ kind: 'settings' });
  }, [updateSettings, persistence, report]);

  if (session !== null) {
    return (
      <SessionView
        model={model}
        session={session}
        autosave={settings.autosave}
        onToggleAutosave={() => void toggleAutosave()}
      />
    );
  }

  const schemas = model.project.manifest.schemas;
  return (
    <div className="flex h-screen flex-col bg-canvas text-body text-text">
      <div className="flex min-h-0 flex-1">
        <LeftColumn
          schemas={schemas}
          activeId={null}
          onSelect={model.select}
          onCreate={model.create}
          onRename={model.rename}
          onDelete={model.remove}
        />
        <main className="flex min-w-0 shrink basis-140 grow-999 flex-col">
          {model.notice ? (
            <AlertBar message={noticeText(t, model.notice)} onDismiss={() => report(null)} />
          ) : null}
          <NoSession
            kind={model.loading ? 'loading' : schemas.length === 0 ? 'empty' : 'none-open'}
            onCreateFirst={() => model.create(t('editor.screen.firstDiagramName'))}
            onBack={model.leave}
          />
        </main>
      </div>
    </div>
  );
}
