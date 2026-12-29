import type { BootResult } from './boot';
import type { PlatformLoader } from './platform';

export type BootState = BootLoading | BootFailed | BootReady;

export interface BootLoading {
  status: 'loading';
}

export interface BootFailed {
  status: 'failed';
}

export interface BootReady {
  status: 'ready';
  result: BootResult;
  crashedDir: string | null;
}

export type AppScreen = ProjectsAppScreen | EditorAppScreen;

export interface ProjectsAppScreen {
  name: 'projects';
}

export interface EditorAppScreen {
  name: 'editor';
  dir: string;
}

export interface AppProps {
  platform?: PlatformLoader;
}

export interface AppShellProps {
  result: BootResult;
  leftOpen: string | null;
}
