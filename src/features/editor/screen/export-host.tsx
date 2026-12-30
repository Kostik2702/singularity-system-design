import { useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from '@/i18n';
import { LazyWindow } from '@/features/app-context';
import type { ExportHostProps } from '@/common/types/features/editor/screen/export-host';

function subscribeToNothing() {
  return () => {};
}

function loadWindow() {
  return import('@/features/export');
}

/**
 * Subscribed to the schema only while open, so a closed dialog is not drawn again for every edit.
 * Its code comes with the first opening.
 */
export function ExportHost({ open, store, schemaName, ...props }: ExportHostProps) {
  const schema = useSyncExternalStore(
    open ? store.subscribe : subscribeToNothing,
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
