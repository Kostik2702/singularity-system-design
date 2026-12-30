import { useRef } from 'react';
import type { NoticeBarProps } from '@/common/types/features/editor/screen/frame-alerts';
import { useTranslation } from '@/i18n';
import { Notice } from '@/ui/components/notice';
import { noticeText } from '@/features/editor/screen/errors';
import { useShowNewBar } from './show-bar';

/** A warning, not an error. A new one can take the place of the old. */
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
