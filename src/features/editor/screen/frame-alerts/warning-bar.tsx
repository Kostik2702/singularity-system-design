import { useRef } from 'react';
import type { WarningBarProps } from '../../../../common/types/features/editor/frame-alerts';
import { useTranslation } from '../../../../i18n';
import { Notice } from '../../../../ui/components/notice';
import { focusAfterBar, handOnFocus } from './bar-focus';
import { useShowNewBar } from './show-bar';

/** A warning bar. Gone with the focus inside it, closed or not, it hands the focus on. */
export function WarningBar({ children, actions, onDismiss }: WarningBarProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);

  useShowNewBar(ref);

  function holdBar(node: HTMLDivElement | null) {
    ref.current = node;

    // the cleanup runs before the node is taken out: the focus is still in it (G-46)
    return () => handOnFocus(node);
  }

  function dismiss() {
    if (ref.current?.contains(document.activeElement)) {
      focusAfterBar();
    }

    onDismiss();
  }

  return (
    <div ref={holdBar}>
      <Notice
        view="bar"
        tone="warning"
        actions={actions}
        onDismiss={dismiss}
        dismissLabel={t('editor.screen.dismiss')}
      >
        {children}
      </Notice>
    </div>
  );
}
