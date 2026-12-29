import type { ReactNode } from 'react';
import type { EditorSession } from './editor-session';
import type { Project } from '../../storage/project';
import type { AppContextValue } from '../app-context/app-context';

export interface SavedApartSchema {
  id: string;
  lacks: boolean;
  /** Where the focus was before the window. */
  opener: HTMLElement | null;
}

export interface SavedApartBarProps {
  model: EditorSession;
}

export interface SavedApartViews {
  bar: ReactNode;
  window: ReactNode;
}

export interface SavedApartWindowProps {
  model: EditorSession;
  lacksContracts(
    storage: AppContextValue['storage'],
    project: Project,
    id: string,
  ): Promise<boolean>;
}

export interface AskedSavedApartSchema extends SavedApartSchema {
  open: boolean;
}
