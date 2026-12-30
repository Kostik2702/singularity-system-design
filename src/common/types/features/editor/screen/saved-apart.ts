import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react';
import type { Project } from '@/common/types/storage/projects/project';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';

export interface SavedApartSchema {
  id: string;
  isMissingContracts: boolean;
  /** Where the focus was before the window. */
  opener: HTMLElement | null;
}

export interface SavedApartBarProps {
  model: EditorSession;
}

export interface SavedApartTextBarProps extends SavedApartBarProps {
  /** The first schema of `returned`: the one the bar tells of. */
  id: string;
}

export interface SavedApartLostBarProps extends SavedApartBarProps {
  session: NonNullable<EditorSession['session']>;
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
