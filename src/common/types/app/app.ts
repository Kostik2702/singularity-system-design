import type { BootResult } from './boot';
import type { PlatformLoader } from './platform';
import type { LOAD_STATUS } from '../../constants/features/load-status';
import type { APP_SCREEN } from '../../constants/app/app-screen';

export type BootState = BootLoading | BootFailed | BootReady;

export interface BootLoading {
  status: typeof LOAD_STATUS.loading;
}

export interface BootFailed {
  status: typeof LOAD_STATUS.failed;
}

export interface BootReady {
  status: typeof LOAD_STATUS.ready;
  result: BootResult;
  crashedDir: string | null;
}

export type AppScreen = ProjectsAppScreen | EditorAppScreen;

export interface ProjectsAppScreen {
  name: typeof APP_SCREEN.projects;
}

export interface EditorAppScreen {
  name: typeof APP_SCREEN.editor;
  dir: string;
}

export interface AppProps {
  platform?: PlatformLoader;
}

export interface AppShellProps {
  result: BootResult;
  leftOpen: string | null;
}
