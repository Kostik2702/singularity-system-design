import { useEffect, useState } from 'react';
import type { SavedApartTextBarProps } from '@/common/types/features/editor/screen/saved-apart';
import { useTranslation } from '@/i18n';
import { useAppContext } from '@/features/app-context';
import { WarningBar } from '@/features/editor/screen/frame-alerts';
import { lacksContracts } from './lacks-contracts';

/** Stands in when the code of the window did not come. */
export function TextBar({ model, id }: SavedApartTextBarProps) {
  const { t } = useTranslation();
  const { storage } = useAppContext();
  const [lackingId, setLackingId] = useState<string | null>(null);

  useEffect(() => {
    void lacksContracts(storage, model.project, id).then((isLacking) =>
      setLackingId(isLacking ? id : null),
    );
  }, [storage, model.project, id]);

  const name = model.project.manifest.schemas.find((schema) => schema.id === id)?.name;

  return (
    <WarningBar onDismiss={() => model.takeReturned(id)}>
      {t('editor.screen.savedApart.text', { name })}
      {lackingId === id ? ` ${t('editor.screen.savedApart.noContracts')}` : null}
    </WarningBar>
  );
}
