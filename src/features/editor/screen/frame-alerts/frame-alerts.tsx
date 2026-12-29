import { NOTICE_KIND } from '../../../../common/constants/features/notice-kind';
import { PERSISTENCE_STATUS } from '../../../../common/constants/editor/persistence-status';
import type { FrameAlertsProps } from '../../../../common/types/features/editor/frame-alerts';
import type { EditorNotice } from '../../../../common/types/features/editor/screen-notices';
import { useTranslation } from '../../../../i18n';
import { AlertBar } from '../alert-bar';
import { noticeText } from '../errors';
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

/**
 * The bars above the centre, the same in both views: the yellow area, then the red bars, which do not scroll: the
 * notice of the screen and the failed write (С-04, С-05).
 */
export function FrameAlerts({ model, session }: FrameAlertsProps) {
  const { t } = useTranslation();
  const { notice, report } = model;
  const { saveState, saveText } = useSaveFailure(session.persistence, t);
  // a warning, not an error: it stands with the other yellow bars
  const warning = warningOf(notice);

  return (
    <>
      <ProjectBars store={session.store} opened={session.opened}>
        {warning ? <NoticeBar notice={warning} onDismiss={() => report(null)} /> : null}
      </ProjectBars>
      {notice && !warning ? (
        <AlertBar message={noticeText(t, notice)} onDismiss={() => report(null)} />
      ) : null}
      {saveState === PERSISTENCE_STATUS.error ? <AlertBar message={saveText} /> : null}
    </>
  );
}
