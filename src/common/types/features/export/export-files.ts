import type { MarkdownLabels } from '@/common/types/export/export-markdown';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { EXPORT_SCOPE } from '@/common/constants/features/export/export-scope';
import type { EXPORT_FORMAT } from '@/common/constants/features/export/export-format';
import type { CONTRACTS_READ_FAILURE } from '@/common/constants/editor/contracts-read-failure';

export type ExportScope = ValueOf<typeof EXPORT_SCOPE>;

export type ExportFormat = ValueOf<typeof EXPORT_FORMAT>;

export interface SheetStamp {
  projectName: string;
  /** Counted from 1. */
  index: number;
  total: number;
  /** ISO timestamp. */
  modified: string;
}

export interface SheetJob {
  schema: SchemaFile;
  stamp: SheetStamp;
  /** Of the whole sheet; absent: the interface language. */
  language?: string;
}

/** Replaceable: the real one needs a browser. */
export interface SheetRenderer {
  png(job: SheetJob): Promise<Uint8Array>;
  svg(job: SheetJob): Promise<string>;
}

export type ContractsReadFailure = ValueOf<typeof CONTRACTS_READ_FAILURE>;

export interface ExportRequest {
  storage: StorageAdapter;
  project: Project;
  /** As in the editor now, saved or not. */
  schema: SchemaFile;
  scope: ExportScope;
  format: ExportFormat;
  folder: string;
  labels: MarkdownLabels;
  /**
   * The language of `labels`, for all that is worded after the click; absent: the interface
   * language.
   */
  language?: string;
  renderer: SheetRenderer;
  /**
   * For Markdown: the open document with unsaved edits, else a read around the store. Absent: no
   * contracts. Other schemas of a project export are always read from disk.
   */
  readContracts?: () => Promise<ProjectResult<ContractsFile | null>>;
}

export interface ExportItem {
  entry: ProjectSchemaEntry;
  schema: SchemaFile;
  index: number;
}

export interface ExportContractsFailure {
  reason: ContractsReadFailure;
  schemaName: string;
}

export interface ExportTextFile {
  name: string;
  text: string;
}

export interface ExportPictureFile {
  name: string;
  write(path: string): Promise<void>;
}

export type ExportProject = Pick<ExportRequest, 'storage' | 'project'>;

export interface ContractsReadTarget extends ExportProject {
  entry: ProjectSchemaEntry;
  schemaName: string;
}

export interface ExportErrorDetails {
  cause?: unknown;
  contracts?: ExportContractsFailure;
}

/** Names are compared by `pathKey`: `given` are taken, `asked` are wanted by others. */
export interface TakenNames {
  given: ReadonlySet<string>;
  /** Only for a suffixed name; without it `given`. */
  asked?: ReadonlySet<string>;
}
