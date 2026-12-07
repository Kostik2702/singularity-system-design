import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppContextProvider } from '../features/app-context';
import type { AppContextValue, SaveSettingsResult, UnsavedWork } from '../features/app-context';
import { EditorScreen } from '../features/editor';
import type { EditorProject } from '../features/editor';
import { ProjectsScreen } from '../features/projects';
import { SettingsDialog } from '../features/settings';
import { detectLanguage, i18n, initI18n, setLanguage, useTranslation } from '../i18n';
import { saveSettings } from '../storage/settings';
import type { Settings } from '../storage/settings';
import { Button } from '../ui/components/button';
import { Dialog } from '../ui/components/dialog';
import { applyTheme } from '../ui/theme';
import { boot } from './boot';
import { createCloseGuard } from './close-guard';
import type { CloseGuard } from './close-guard';
import { CloseGuardDialog, failureReason } from './close-guard-dialog';
import type { BootResult } from './boot';
import { loadPlatform } from './platform';
import type { PlatformLoader } from './platform';
import { ErrorPanel, ScreenBoundary } from './screen-boundary';

type BootState =
  { status: 'loading' } | { status: 'failed' } | { status: 'ready'; result: BootResult };

type Screen = { name: 'projects' } | { name: 'editor'; project: EditorProject };

export function App({ platform = loadPlatform }: { platform?: PlatformLoader }) {
  // The loading and failure screens need texts before the settings are known.
  if (!i18n.isInitialized) initI18n(null);

  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<BootState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    boot(platform).then(
      (result) => {
        if (!cancelled) setState({ status: 'ready', result });
      },
      (error: unknown) => {
        console.error('Startup failed', error);
        if (!cancelled) setState({ status: 'failed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [platform, attempt]);

  if (state.status === 'loading') return <Loading />;
  if (state.status === 'failed') {
    return (
      <ErrorPanel
        onRetry={() => {
          setState({ status: 'loading' });
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  return <AppShell result={state.result} />;
}

function Loading() {
  const { t } = useTranslation();
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas text-body text-muted">
      {t('app.loading')}
    </main>
  );
}

function AppShell({ result }: { result: BootResult }) {
  const { platform } = result;
  const [settings, setSettings] = useState<Settings>(result.settings);
  const latest = useRef(settings);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [screen, setScreen] = useState<Screen>({ name: 'projects' });
  const [settingsOpen, setSettingsOpen] = useState(false);

  const updateSettings = useCallback(
    (patch: Partial<Settings>): Promise<SaveSettingsResult> => {
      const next = { ...latest.current, ...patch };
      latest.current = next;
      setSettings(next);
      if ('theme' in patch) applyTheme(next.theme);
      if ('language' in patch) void setLanguage(next.language ?? detectLanguage());
      // One write at a time, in order: an older state must not land after a newer one.
      const saved = saveQueue.current.then(async (): Promise<SaveSettingsResult> => {
        try {
          await saveSettings(platform.storage, platform.settingsPath, next);
          return { ok: true };
        } catch (error) {
          return { ok: false, error };
        }
      });
      saveQueue.current = saved;
      return saved;
    },
    [platform],
  );

  const openSettings = useCallback(() => setSettingsOpen(true), []);

  const { t } = useTranslation();
  const unsavedWork = useRef<UnsavedWork | null>(null);
  /** The final writes of the screens that have gone: the window waits for them. They never reject. */
  const departing = useRef(new Set<Promise<void>>());
  /** A screen went away with its last changes unwritten; it outlives the screen that could show it. */
  const [leftover, setLeftover] = useState<{ error: Error } | null>(null);
  const leftReason = leftover === null ? '' : failureReason(t, leftover.error);
  const setUnsavedWork = useCallback((work: UnsavedWork | null) => {
    const gone = unsavedWork.current;
    unsavedWork.current = work;
    if (work !== null || gone === null) return;
    // The screen is unmounting and its final write is already under way: wait for it here, and
    // report a failure afterwards (the screen that could show it no longer exists). Unsaved changes
    // without a failed write (autosave off, a crashed screen) are not this dialog's business.
    const final = (async () => {
      await gone.flush();
      const error = gone.lastError();
      if (unsavedWork.current === gone || error === null || !gone.hasUnsavedChanges()) return;
      setLeftover({ error });
    })();
    departing.current.add(final);
    void final.finally(() => departing.current.delete(final));
  }, []);

  const [closeGuard, setCloseGuard] = useState<CloseGuard | null>(null);
  useEffect(() => {
    // The getters read the refs at the moment of the request, not at the last render.
    const guard = createCloseGuard({
      getWork: () => unsavedWork.current,
      getAutosave: () => latest.current.autosave,
      whenIdle: async () => {
        // A write queued while this one runs is waited for too. `saved` never rejects (see `updateSettings`).
        for (;;) {
          const last = saveQueue.current;
          await Promise.all([last, ...departing.current]);
          if (last === saveQueue.current && departing.current.size === 0) return;
        }
      },
    });
    setCloseGuard(guard);
    if (platform.onCloseRequested === undefined) {
      window.addEventListener('beforeunload', guard.onBeforeUnload);
      return () => window.removeEventListener('beforeunload', guard.onBeforeUnload);
    }
    const unlisten = platform.onCloseRequested(guard.onCloseRequest);
    unlisten.catch((error: unknown) => console.error('Close guard is not registered', error));
    return () => {
      void unlisten.then(
        (off) => off(),
        () => {},
      );
    };
  }, [platform]);

  const value = useMemo<AppContextValue>(
    () => ({
      storage: platform.storage,
      settings,
      updateSettings,
      projectsRoot: settings.projectsRoot ?? platform.defaultProjectsRoot,
      platform: {
        kind: platform.kind,
        pickDirectory: platform.pickDirectory,
        defaultProjectsRoot: platform.defaultProjectsRoot,
      },
      openSettings,
      settingsWarnings: result.warnings,
      setUnsavedWork,
    }),
    [platform, settings, updateSettings, openSettings, result.warnings, setUnsavedWork],
  );

  const toProjects = useCallback(() => setScreen({ name: 'projects' }), []);

  return (
    <AppContextProvider value={value}>
      <ScreenBoundary key={screen.name} onBack={toProjects}>
        {screen.name === 'projects' ? (
          <ProjectsScreen onOpen={(project) => setScreen({ name: 'editor', project })} />
        ) : (
          <EditorScreen project={screen.project} onBack={toProjects} />
        )}
      </ScreenBoundary>
      {closeGuard ? <CloseGuardDialog guard={closeGuard} /> : null}
      <Dialog
        open={leftover !== null}
        onOpenChange={(next) => {
          if (!next) setLeftover(null);
        }}
        title={t('closing.leftTitle')}
        description={<span data-testid="left-unsaved-dialog">{t('closing.leftDescription')}</span>}
        actions={
          <Button variant="primary" onClick={() => setLeftover(null)}>
            {t('common.done')}
          </Button>
        }
      >
        {leftReason ? (
          <p role="alert" className="text-body text-danger">
            {leftReason}
          </p>
        ) : null}
      </Dialog>
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </AppContextProvider>
  );
}
