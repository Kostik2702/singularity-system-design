import { useSyncExternalStore } from 'react';
import type { SavedApartLostBarProps } from '@/common/types/features/editor/saved-apart';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';
import { useAppContext } from '@/features/app-context';
import { WarningBar } from '@/features/editor/screen/frame-alerts';
import { barStands } from '@/features/editor/screen/project-session';

/** The yellow bar of the open schema that is lost and has nothing to save. */
export function LostBar({ model, session }: SavedApartLostBarProps) {
  const { t } = useTranslation();
  const { settings } = useAppContext();

  // the bar depends on whether something is edited
  useSyncExternalStore(session.store.subscribe, () => {
    const { schemaDirty, contractsDirty } = session.store.getState();

    return schemaDirty || contractsDirty;
  });

  if (!barStands(model, settings.autosave)) {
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
