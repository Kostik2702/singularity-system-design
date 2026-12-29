import { useMemo, useSyncExternalStore } from 'react';
import type { EditorStore } from '../../../common/types/editor/store';
import type { ExportDialogProps } from '../../../common/types/features/export/export-dialog';
import { useTranslation } from '../../../i18n';
import { LazyWindow } from '../../app-context';

const NEVER_CHANGES = () => () => {};
const loadWindow = () => import('../../export');

/**
 * The export dialog takes the schema to write out. It is subscribed to the schema only while it is
 * open: a closed dialog is not drawn again for every edit of the sheet. Its code comes with its first
 * opening (SSD-920).
 */
export function ExportHost({
  open,
  store,
  schemaName,
  ...props
}: Omit<ExportDialogProps, 'schema'> & {
  store: EditorStore;
  schemaName: string;
}) {
  const schema = useSyncExternalStore(
    open ? store.subscribe : NEVER_CHANGES,
    () => store.getState().schema,
  );
  const exportSchema = useMemo(() => ({ ...schema, name: schemaName }), [schema, schemaName]);
  const { t } = useTranslation();

  return (
    <LazyWindow open={open} onClose={props.onClose} title={t('export.title')} load={loadWindow}>
      {({ ExportDialog }) => <ExportDialog open={open} schema={exportSchema} {...props} />}
    </LazyWindow>
  );
}
