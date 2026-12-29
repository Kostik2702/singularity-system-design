import type { MarkdownLabels } from '@/common/types/export/export-markdown';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project, ProjectResult } from '@/common/types/storage/project';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { EXPORT_SCOPE } from '@/common/constants/features/export-scope';
import type { EXPORT_FORMAT } from '@/common/constants/features/export-format';
import type { CONTRACTS_READ_FAILURE } from '@/common/constants/editor/contracts-read-failure';

export type ExportScope = ValueOf<typeof EXPORT_SCOPE>;

export type ExportFormat = ValueOf<typeof EXPORT_FORMAT>;

/** What the stamp of an exported sheet says. */
export interface SheetStamp {
  projectName: string;
  /** Position of the schema in the project, counted from 1. */
  index: number;
  total: number;
  /** ISO timestamp. */
  modified: string;
}

export interface SheetJob {
  schema: SchemaFile;
  stamp: SheetStamp;
  /** The language of the whole sheet; without it that of the interface. */
  language?: string;
}

/** Draws one schema as a sheet with its stamp. Replaceable: the real one needs a browser. */
export interface SheetRenderer {
  png(job: SheetJob): Promise<Uint8Array>;
  svg(job: SheetJob): Promise<string>;
}

/** Why the contracts file of a schema could not be read for the export (3.6). */
export type ContractsReadFailure = ValueOf<typeof CONTRACTS_READ_FAILURE>;

export interface ExportRequest {
  storage: StorageAdapter;
  project: Project;
  /** The sheet as it is in the editor now, saved or not. */
  schema: SchemaFile;
  scope: ExportScope;
  format: ExportFormat;
  folder: string;
  labels: MarkdownLabels;
  /** The language of `labels`, for all that is worded after the click; without it that of the interface. */
  language?: string;
  renderer: SheetRenderer;
  /**
   * Markdown: the contracts of `schema` as the session lends them (`Session.contracts.readForExport`): the open
   * document with its unsaved edits, else the file read around the store. Without it the schema is written
   * without contracts; the other schemas of a whole-project export are always read from disk.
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

/** The project an export reads and the storage it lies in. */
export type ExportProject = Pick<ExportRequest, 'storage' | 'project'>;

/** The contracts file being read, as its failure is told: the schema it belongs to and where it lies. */
export interface ContractsReadTarget extends ExportProject {
  entry: ProjectSchemaEntry;
  schemaName: string;
}

export interface ExportErrorDetails {
  cause?: unknown;
  contracts?: ExportContractsFailure;
}

/** The file names a new one must miss, by `pathKey`: `given` are taken, `asked` are wanted by others. */
export interface TakenNames {
  given: ReadonlySet<string>;
  /** Only for a suffixed name; without it `given`. */
  asked?: ReadonlySet<string>;
}
