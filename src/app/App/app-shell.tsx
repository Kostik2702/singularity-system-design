import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { AppScreen, AppShellProps } from '@/common/types/app/app';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';
import { APP_SCREEN } from '@/common/constants/app/app-screen';
import { AppContextProvider } from '@/features/app-context';
import { EditorScreen } from '@/features/editor';
import { ProjectsScreen } from '@/features/projects';
import { CloseGuardDialog } from '@/app/close-guard-dialog';
import { LeftoverDialog } from '@/app/leftover-dialog';
import { forgetOpenProject, rememberOpenProject } from '@/app/page-restart';
import { PageRestartDialog } from '@/app/page-restart-dialog';
import { ScreenBoundary } from '@/app/screen-boundary';
import { SettingsHost } from '@/app/settings-host';
import { useCloseGuard } from '@/app/use-close-guard';
import { useSettingsStore } from '@/app/use-settings-store';
import { useUnsavedWorkRegistry } from '@/app/use-unsaved-work-registry';

export function AppShell({ result, leftOpen }: AppShellProps) {
  const { platform } = result;
  const [screen, setScreen] = useState<AppScreen>({ name: APP_SCREEN.projects });
  const [isSettingsOpen, setSettingsOpen] = useState(false);
  const [crashedDir, setCrashedDir] = useState(leftOpen);

  const settingsStore = useSettingsStore(platform, result.settings);
  const { settings, updateSettings } = settingsStore;
  const registry = useUnsavedWorkRegistry();
  const closeGuard = useCloseGuard(platform, registry, settingsStore);
  const isCloseAsked = useSyncExternalStore(closeGuard.subscribe, () => closeGuard.getState().open);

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

  function handleReopen() {
    if (crashedDir !== null) {
      openProject(crashedDir);
    }
  }

  // a window is open above the screen
  const isRecoveryOpen = crashedDir !== null || registry.leftover !== null;
  const isCovered = isRecoveryOpen || isSettingsOpen || isCloseAsked;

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
        onOpen={handleReopen}
      />
      <SettingsHost open={isSettingsOpen} onClose={() => setSettingsOpen(false)} />
    </AppContextProvider>
  );
}
