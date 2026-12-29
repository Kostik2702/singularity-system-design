import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';

export interface DeleteSchemaDialogProps {
  /** Список, в котором вопрос называет место схемы: «N из M». */
  schemas: readonly ProjectSchemaEntry[];
  /** О какой схеме спрашивают; null - вопрос закрыт. */
  schema: ProjectSchemaEntry | null;
  onConfirm(schema: ProjectSchemaEntry): void;
  /** После любого ответа, после `onConfirm`. */
  onClose(): void;
}
