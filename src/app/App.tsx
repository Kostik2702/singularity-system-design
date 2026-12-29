import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { BootState, AppScreen, AppProps, AppShellProps } from '../common/types/app/app';
import type { AppContextValue } from '../common/types/features/app-context/app-context';
import { LOAD_STATUS } from '../common/constants/features/load-status';
import { APP_SCREEN } from '../common/constants/app/app-screen';
import { AppContextProvider } from '../features/app-context';
import { EditorScreen } from '../features/editor';
import { ProjectsScreen } from '../features/projects';
import { useTranslation } from '../i18n';
import { boot } from './boot';
import { CloseGuardDialog } from './close-guard-dialog';
import { LeftoverDialog } from './leftover-dialog';
import { forgetOpenProject, rememberOpenProject, takeOpenProject } from './page-restart';
import { PageRestartDialog } from './page-restart-dialog';
import { loadPlatform } from './platform';
import { ErrorPanel, ScreenBoundary } from './screen-boundary';
import { SettingsHost } from './settings-host';
import { useCloseGuard } from './use-close-guard';
import { useSettingsStore } from './use-settings-store';
import { useUnsavedWorkRegistry } from './use-unsaved-work-registry';

export function App({ platform = loadPlatform }: AppProps) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<BootState>({ status: LOAD_STATUS.loading });

  useEffect(() => {
    let cancelled = false;

    boot(platform).then(
      (result) => {
        // Taken only by the run that reaches the screen: a failed start and StrictMode's cancelled
        // run leave the record for the next one.
        if (!cancelled) {
          setState({ status: LOAD_STATUS.ready, result, crashedDir: takeOpenProject() });
        }
      },
      (error: unknown) => {
        console.error('Startup failed', error);

        if (!cancelled) {
          setState({ status: LOAD_STATUS.failed });
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [platform, attempt]);

  if (state.status === LOAD_STATUS.loading) {
    return <Loading />;
  }

  if (state.status === LOAD_STATUS.failed) {
    return (
      <ErrorPanel
        onRetry={() => {
          setState({ status: LOAD_STATUS.loading });
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  return <AppShell result={state.result} leftOpen={state.crashedDir} />;
}

function Loading() {
  const { t } = useTranslation();

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas text-body text-muted">
      {t('app.loading')}
    </main>
  );
}

function AppShell({ result, leftOpen }: AppShellProps) {
  const { platform } = result;
  const [screen, setScreen] = useState<AppScreen>({ name: APP_SCREEN.projects });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [crashedDir, setCrashedDir] = useState(leftOpen);

  const settingsStore = useSettingsStore(platform, result.settings);
  const { settings, updateSettings } = settingsStore;
  const registry = useUnsavedWorkRegistry();
  const closeGuard = useCloseGuard(platform, registry, settingsStore);
  const closeAsked = useSyncExternalStore(closeGuard.subscribe, () => closeGuard.getState().open);

  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const { setUnsavedWork } = registry;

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

  const toProjects = useCallback(() => setScreen({ name: APP_SCREEN.projects }), []);
  // Recorded before the editor reads the disk: opening a project may itself crash the page.
  const openProject = useCallback((dir: string) => {
    rememberOpenProject(dir);
    setCrashedDir(null);
    setScreen({ name: APP_SCREEN.editor, dir });
  }, []);

  // Erased when the list is shown, not when leaving is asked for: until then the project is open.
  useEffect(() => {
    if (screen.name === APP_SCREEN.projects) {
      forgetOpenProject();
    }
  }, [screen.name]);

  // a window is open above the screen
  const isRecoveryOpen = crashedDir !== null || registry.leftover !== null;
  const isCovered = isRecoveryOpen || settingsOpen || closeAsked;

  return (
    <AppContextProvider value={value}>
      <ScreenBoundary key={screen.name} onBack={toProjects}>
        {screen.name === APP_SCREEN.projects ? (
          <ProjectsScreen onOpen={(project) => openProject(project.dir)} covered={isCovered} />
        ) : (
          <EditorScreen dir={screen.dir} onBack={toProjects} />
        )}
      </ScreenBoundary>
      <CloseGuardDialog guard={closeGuard} />
      <LeftoverDialog leftover={registry.leftover} onClose={registry.dismissLeftover} />
      <PageRestartDialog
        open={crashedDir !== null}
        onBack={() => setCrashedDir(null)}
        onOpen={() => {
          if (crashedDir !== null) {
            openProject(crashedDir);
          }
        }}
      />
      <SettingsHost open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </AppContextProvider>
  );
}
