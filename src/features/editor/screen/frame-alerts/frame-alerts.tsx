import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { PERSISTENCE_STATUS } from '@/common/constants/editor/persistence-status';
import type { FrameAlertsProps } from '@/common/types/features/editor/screen/frame-alerts';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import { useTranslation } from '@/i18n';
import { AlertBar } from '@/features/editor/screen/alert-bar';
import { noticeText } from '@/features/editor/screen/errors';
import { NoticeBar } from './notice-bar';
import { ProjectBars } from './project-bars';
import { useSaveFailure } from './use-save-failure';

function warningOf(notice: EditorNotice | null): EditorNotice | null {
  const isWarning =
    notice?.kind === NOTICE_KIND.contractsAside ||
    notice?.kind === NOTICE_KIND.contractsStartedOver ||
    notice?.kind === NOTICE_KIND.deletedFileKept;

  return isWarning ? notice : null;
}

/** The red bars do not scroll, unlike the yellow area above them. */
export function FrameAlerts({ model, session }: FrameAlertsProps) {
  const { t } = useTranslation();
  const { notice, report, sheetAside, closeSheetAside } = model;
  const { saveState, saveText } = useSaveFailure(session.persistence, t);
  // A warning, not an error: it stands with the other yellow bars
  const warning = warningOf(notice);

  return (
    <>
      <ProjectBars store={session.store} opened={session.opened}>
        {sheetAside ? <NoticeBar notice={sheetAside} onDismiss={closeSheetAside} /> : null}
        {warning ? <NoticeBar notice={warning} onDismiss={() => report(null)} /> : null}
      </ProjectBars>
      {notice && !warning ? (
        <AlertBar message={noticeText(t, notice)} onDismiss={() => report(null)} />
      ) : null}
      {saveState === PERSISTENCE_STATUS.error ? <AlertBar message={saveText} /> : null}
    </>
  );
}
