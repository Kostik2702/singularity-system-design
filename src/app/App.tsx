import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppContextProvider } from '../features/app-context';
import type { AppContextValue } from '../features/app-context';
import { EditorScreen } from '../features/editor';
import { ProjectsScreen } from '../features/projects';
import { SettingsDialog } from '../features/settings';
import { useTranslation } from '../i18n';
import { boot } from './boot';
import type { BootResult } from './boot';
import { CloseGuardDialog } from './close-guard-dialog';
import { LeftoverDialog } from './leftover-dialog';
import { loadPlatform } from './platform';
import type { PlatformLoader } from './platform';
import { ErrorPanel, ScreenBoundary } from './screen-boundary';
import { useCloseGuard } from './use-close-guard';
import { useSettingsStore } from './use-settings-store';
import { useUnsavedWorkRegistry } from './use-unsaved-work-registry';

type BootState =
  { status: 'loading' } | { status: 'failed' } | { status: 'ready'; result: BootResult };

type Screen = { name: 'projects' } | { name: 'editor'; dir: string };

export function App({ platform = loadPlatform }: { platform?: PlatformLoader }) {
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
  const [screen, setScreen] = useState<Screen>({ name: 'projects' });
  const [settingsOpen, setSettingsOpen] = useState(false);

  const settingsStore = useSettingsStore(platform, result.settings);
  const { settings, updateSettings } = settingsStore;
  const registry = useUnsavedWorkRegistry();
  const closeGuard = useCloseGuard(platform, registry, settingsStore);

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

  const toProjects = useCallback(() => setScreen({ name: 'projects' }), []);

  return (
    <AppContextProvider value={value}>
      <ScreenBoundary key={screen.name} onBack={toProjects}>
        {screen.name === 'projects' ? (
          <ProjectsScreen onOpen={(project) => setScreen({ name: 'editor', dir: project.dir })} />
        ) : (
          <EditorScreen dir={screen.dir} onBack={toProjects} />
        )}
      </ScreenBoundary>
      <CloseGuardDialog guard={closeGuard} />
      <LeftoverDialog leftover={registry.leftover} onClose={registry.dismissLeftover} />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </AppContextProvider>
  );
}
