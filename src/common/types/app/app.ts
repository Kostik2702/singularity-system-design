import type { BootResult } from './boot';

export type BootState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; result: BootResult; crashedDir: string | null };

export type AppScreen = { name: 'projects' } | { name: 'editor'; dir: string };
