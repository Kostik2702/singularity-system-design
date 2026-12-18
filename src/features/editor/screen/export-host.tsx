import { useMemo, useSyncExternalStore, type ComponentProps } from 'react';
import type { EditorStore } from '../../../editor';
import { ExportDialog } from '../../export';

const NEVER_CHANGES = () => () => {};

/**
 * The export dialog takes the schema to write out. It is subscribed to the schema only while it is
 * open: a closed dialog is not drawn again for every edit of the sheet.
 */
export function ExportHost({
  open,
  store,
  schemaName,
  ...props
}: Omit<ComponentProps<typeof ExportDialog>, 'schema'> & {
  store: EditorStore;
  schemaName: string;
}) {
  const schema = useSyncExternalStore(
    open ? store.subscribe : NEVER_CHANGES,
    () => store.getState().schema,
  );
  const exportSchema = useMemo(() => ({ ...schema, name: schemaName }), [schema, schemaName]);
  return <ExportDialog open={open} schema={exportSchema} {...props} />;
}
