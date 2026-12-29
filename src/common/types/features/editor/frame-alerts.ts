import type { OpeningRemoval, EditorNotice } from './screen-notices';
import type { Session } from './project-session';
import type { EditorSession } from './editor-session';
import type { SharedSchemaFile } from '../../storage/project';
import type { EditorStore } from '../../editor/store';
import type { ReactNode } from 'react';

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
