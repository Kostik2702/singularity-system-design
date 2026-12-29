import type { ExportDialogProps } from '../export/export-dialog';
import type { EditorStore } from '../../editor/store';

export interface ExportHostProps extends Omit<ExportDialogProps, 'schema'> {
  store: EditorStore;
  schemaName: string;
}
