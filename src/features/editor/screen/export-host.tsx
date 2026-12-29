import { useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from '@/i18n';
import { LazyWindow } from '@/features/app-context';
import type { ExportHostProps } from '@/common/types/features/editor/export-host';

function NEVER_CHANGES() {
  return () => {};
}

function loadWindow() {
  return import('@/features/export');
}

/**
 * The export dialog takes the schema to write out. It is subscribed to the schema only while it is
 * open: a closed dialog is not drawn again for every edit of the sheet. Its code comes with its first
 * opening (SSD-920).
 */
export function ExportHost({ open, store, schemaName, ...props }: ExportHostProps) {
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
