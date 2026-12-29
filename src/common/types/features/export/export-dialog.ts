import type { ContractsFile } from '../../model/contracts/contracts-file';
import type { SchemaFile } from '../../model/schema/schema';
import type { Project, ProjectResult } from '../../storage/project';
import type { SheetRenderer } from './export-files';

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
