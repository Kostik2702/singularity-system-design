import { useSyncExternalStore } from 'react';
import { useEditor } from '../../../editor';
import { useTranslation } from '../../../i18n';
import { Notice } from '../../../ui/components/notice';
import { errorReason } from '../../app-context';
import { AlertBar } from './alert-bar';
import { noticeText, saveErrorText } from './errors';
import type { EditorSession, Session } from './use-editor-session';

/**
 * The bars above the centre, the same in both views: the notice of the screen, the one-time message about the
 * copy of the contracts file (С-21: a warning, not an error) and the failed write (С-04, С-05).
 */
export function FrameAlerts({ model, session }: { model: EditorSession; session: Session }) {
  const { t } = useTranslation();
  const { persistence } = session;
  const { notice, report } = model;
  const saveState = useSyncExternalStore(persistence.subscribe, () => persistence.status);
  const saveError = useSyncExternalStore(persistence.subscribe, () => persistence.lastError);
  // Both files failed: the text of the schema covers it. Only the contracts are unsaved: their own text.
  const contractsOnly = useEditor((state) => state.contractsDirty && !state.schemaDirty);
  let saveText = saveErrorText(t, saveError);
  if (contractsOnly) {
    const reason = errorReason(t, saveError);
    saveText = `${t('contracts.saveFailed')}${reason === '' ? '' : ` ${reason}`}`;
  }
  return (
    <>
      {notice?.kind === 'contractsAside' || notice?.kind === 'contractsStartedOver' ? (
        <Notice
          view="bar"
          tone="warning"
          onDismiss={() => report(null)}
          dismissLabel={t('editor.screen.dismiss')}
        >
          {noticeText(t, notice)}
        </Notice>
      ) : notice ? (
        <AlertBar message={noticeText(t, notice)} onDismiss={() => report(null)} />
      ) : null}
      {saveState === 'error' ? <AlertBar message={saveText} /> : null}
    </>
  );
}
