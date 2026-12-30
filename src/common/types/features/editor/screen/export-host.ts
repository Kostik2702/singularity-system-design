import type { ExportDialogProps } from '@/common/types/features/export/export-dialog';
import type { EditorStore } from '@/common/types/editor/store';

export interface ExportHostProps extends Omit<ExportDialogProps, 'schema'> {
  store: EditorStore;
  schemaName: string;
}
