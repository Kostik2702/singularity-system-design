import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';

export interface DeleteSchemaDialogProps {
  /** The list in which the question names the place of the schema, as "N of M". */
  schemas: readonly ProjectSchemaEntry[];
  /** `null`: the question is closed. */
  schema: ProjectSchemaEntry | null;
  onConfirm(schema: ProjectSchemaEntry): void;
  /** Called after any answer, after `onConfirm`. */
  onClose(): void;
}
