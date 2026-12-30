import type { ReactNode } from 'react';
import type { SharedSchemaFile } from '@/common/types/storage/projects/project';
import type { EditorStore } from '@/common/types/editor/store';
import type { Session } from '@/common/types/features/editor/session/project-session';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { OpeningRemoval, EditorNotice } from './screen-notices';

export interface WarningBarProps {
  children: ReactNode;
  actions?: ReactNode;
  onDismiss(): void;
}

export interface SharedFilesContextValue {
  files: readonly SharedSchemaFile[];
  close(file: SharedSchemaFile): void;
}

export interface SharedFilesProviderProps {
  initial?: readonly SharedSchemaFile[];
  children: ReactNode;
}

export interface StoreBarProps {
  store: EditorStore;
  closed: WeakSet<EditorStore>;
  children: ReactNode;
}

export interface OpeningBar {
  kind: OpeningRemoval;
  closed: WeakSet<EditorStore>;
}

export interface OpeningBarsProps {
  store: EditorStore;
  opened: Session['opened'];
}

export interface ProjectBarsProps {
  store?: EditorStore;
  opened?: Session['opened'];
  children?: ReactNode;
}

export interface NoticeBarProps {
  notice: EditorNotice;
  onDismiss(): void;
}

export interface FrameAlertsProps {
  model: EditorSession;
  session: Session;
}
