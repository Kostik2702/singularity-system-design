import { useSyncExternalStore } from 'react';
import type { SavedApartLostBarProps } from '@/common/types/features/editor/screen/saved-apart';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';
import { useAppContext } from '@/features/app-context';
import { WarningBar } from '@/features/editor/screen/frame-alerts';
import { isLostBarShown } from '@/features/editor/screen/project-session';

export function LostBar({ model, session }: SavedApartLostBarProps) {
  const { t } = useTranslation();
  const { settings } = useAppContext();

  // The bar depends on whether something is edited
  useSyncExternalStore(session.store.subscribe, () => {
    const { hasUnsavedSchema, hasUnsavedContracts } = session.store.getState();

    return hasUnsavedSchema || hasUnsavedContracts;
  });

  if (!isLostBarShown(model, { isAutosaveOn: settings.autosave })) {
    return null;
  }

  const name = model.project.manifest.schemas.find(
    (schema) => schema.id === session.schemaId,
  )?.name;

  return (
    <WarningBar
      onDismiss={model.hush}
      actions={
        <Button size="xs" onClick={model.saveLost}>
          {t('editor.screen.saveSchema')}
        </Button>
      }
    >
      {t('editor.screen.alerts.schemaRemoved', { name })}
    </WarningBar>
  );
}
