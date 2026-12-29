import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react';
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

export interface SavedApartWatch {
  readonly latest: RefObject<EditorSession>;
  readonly id: string;
  readonly storage: AppContextValue['storage'];
  readonly lacksContracts: SavedApartWindowProps['lacksContracts'];
  show(found: SavedApartSchema): void;
}

export interface SavedApartDialogProps {
  shown: SavedApartSchema | null;
  name: string;
  onKeep(): void;
  onDelete(): void;
}

export interface DeleteAnswerInput {
  model: EditorSession;
  asking: AskedSavedApartSchema | null;
  setAsking: Dispatch<SetStateAction<AskedSavedApartSchema | null>>;
}
