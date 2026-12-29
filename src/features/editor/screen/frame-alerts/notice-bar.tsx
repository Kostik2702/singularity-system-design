import { useRef } from 'react';
import type { NoticeBarProps } from '../../../../common/types/features/editor/frame-alerts';
import { useTranslation } from '../../../../i18n';
import { Notice } from '../../../../ui/components/notice';
import { noticeText } from '../errors';
import { useShowNewBar } from './show-bar';

/**
 * A notice of the screen that is a warning, not an error: the one-time message about the copy of the contracts file
 * (С-21) or about a kept file (SSD-790); a new one can take the place of the old.
 */
export function NoticeBar({ notice, onDismiss }: NoticeBarProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);

  useShowNewBar(ref, notice);

  return (
    <div ref={ref}>
      <Notice
        view="bar"
        tone="warning"
        onDismiss={onDismiss}
        dismissLabel={t('editor.screen.dismiss')}
      >
        {noticeText(t, notice)}
      </Notice>
    </div>
  );
}
