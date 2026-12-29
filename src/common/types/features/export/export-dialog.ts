import type { Ref, RefObject } from 'react';
import type { MarkdownLabels } from '@/common/types/export/export-markdown';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project, ProjectResult } from '@/common/types/storage/project';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';
import type { ExportFormat, ExportScope, SheetRenderer } from './export-files';

export interface ExportDialogProps {
  open: boolean;
  onClose(): void;
  project: Project;
  /** The sheet as it is in the editor now, saved or not. */
  schema: SchemaFile;
  /** Draws a schema as a picture. Default: the real sheet drawn off screen; tests pass their own. */
  renderer?: SheetRenderer;
  /** Markdown: the contracts of `schema` from the session (`Session.contracts.readForExport`); see `runExport`. */
  readContracts?: () => Promise<ProjectResult<ContractsFile | null>>;
}

/** What was chosen in the window and how the last export ended. */
export interface ExportState {
  scope: ExportScope;
  setScope(scope: ExportScope): void;
  format: ExportFormat;
  setFormat(format: ExportFormat): void;
  /** The folder picked for this project; absent: the folder of the project itself. */
  chosen: string | undefined;
  setChosen(folder: string): void;
  /** The picked folder could not be remembered. */
  unsaved: boolean;
  setUnsaved(unsaved: boolean): void;
  busy: boolean;
  setBusy(busy: boolean): void;
  /** The files of the last export; null while there is none to show. */
  files: string[] | null;
  setFiles(files: string[] | null): void;
  error: unknown;
  setError(error: unknown): void;
}

export interface ExportFolderSource {
  open: boolean;
  project: Project;
  storage: StorageAdapter;
  chosen: string | undefined;
}

export interface ExportFolder {
  folder: string;
  /** The folder lies in the project and was not picked in answer to the warning. */
  doubtful: boolean;
  /** Nothing is written there: another project lies in it. */
  withheld: boolean;
  trusted: string | undefined;
  setTrusted(folder: string): void;
  setForeign(foreign: boolean): void;
  holdsForeignProject(): Promise<boolean>;
}

/** What the buttons of the window act on, as of the last render. */
export interface ExportWindow {
  props: ExportDialogProps;
  app: AppContextValue;
  language: string;
  state: ExportState;
  destination: ExportFolder;
}

export interface ExportClick extends ExportWindow {
  labels: MarkdownLabels;
  focusChoose: RefObject<boolean>;
}

export interface ExportActions {
  chooseButton: RefObject<HTMLButtonElement | null>;
  chooseFolder(): Promise<void>;
  run(): Promise<void>;
  dismiss(): void;
}

export interface ExportScopeProps {
  value: ExportScope;
  disabled: boolean;
  onChange(scope: ExportScope): void;
}

export interface ExportFormatProps {
  value: ExportFormat;
  disabled: boolean;
  onChange(format: ExportFormat): void;
}

export interface ExportDestinationProps {
  folder: string;
  withheld: boolean;
  warningId: string;
  busy: boolean;
  buttonRef: Ref<HTMLButtonElement>;
  onChoose(): void;
}

export interface ExportSuccessProps {
  files: string[];
  folder: string;
}

export interface ExportOutcomeProps {
  unsaved: boolean;
  files: string[] | null;
  folder: string;
  error: unknown;
}
