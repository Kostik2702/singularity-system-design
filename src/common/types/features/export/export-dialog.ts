import type { Ref, RefObject } from 'react';
import type { MarkdownLabels } from '@/common/types/export/export-markdown';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';
import type { ExportFormat, ExportScope, SheetRenderer } from './export-files';

export interface ExportDialogProps {
  open: boolean;
  onClose(): void;
  project: Project;
  /** As in the editor now, saved or not. */
  schema: SchemaFile;
  /** Default: the real sheet drawn off screen; tests pass their own. */
  renderer?: SheetRenderer;
  /**
   * For Markdown: the contracts of `schema` from the session (`Session.contracts.readForExport`),
   * see `runExport`.
   */
  readContracts?: () => Promise<ProjectResult<ContractsFile | null>>;
}

export interface ExportState {
  scope: ExportScope;
  setScope(scope: ExportScope): void;
  format: ExportFormat;
  setFormat(format: ExportFormat): void;
  /** The folder picked for this project; absent: the folder of the project itself. */
  chosen: string | undefined;
  setChosen(folder: string): void;
  /** The picked folder could not be remembered. */
  hasUnsavedChanges: boolean;
  setUnsaved(hasUnsavedChanges: boolean): void;
  isBusy: boolean;
  setBusy(isBusy: boolean): void;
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
  isDoubtful: boolean;
  /** Nothing is written there: another project lies in it. */
  isWithheld: boolean;
  trusted: string | undefined;
  setTrusted(folder: string): void;
  setForeign(isForeign: boolean): void;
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
  shouldFocusChoose: RefObject<boolean>;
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
  isWithheld: boolean;
  warningId: string;
  isBusy: boolean;
  buttonRef: Ref<HTMLButtonElement>;
  onChoose(): void;
}

export interface ExportSuccessProps {
  files: string[];
  folder: string;
}

export interface ExportOutcomeProps {
  hasUnsavedChanges: boolean;
  files: string[] | null;
  folder: string;
  error: unknown;
}
