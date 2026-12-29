import type { ReactNode } from 'react';

export type NoticeTone = 'danger' | 'warning' | 'info' | 'neutral';

export type NoticeView = 'bar' | 'inline' | 'panel';

export interface NoticeProps {
  tone?: NoticeTone;
  view?: NoticeView;
  children: ReactNode;
  /** `panel` only. The caller passes a ready element and so picks its level and `tabIndex`. */
  title?: ReactNode;
  /**
   * `panel`: buttons under the text. `bar`: a button before the close button, moved below on a narrow
   * bar.
   */
  actions?: ReactNode;
  /** `bar` only. The close button needs `dismissLabel` too. */
  onDismiss?: () => void;
  /** `bar` only: accessible name of the close button. */
  dismissLabel?: string;
  /** False hides the tone icon (`AlertBar` is a bar without it). */
  showIcon?: boolean;
  className?: string;
}

export interface NoticeBarClasses {
  border: string;
  text: string;
}

export interface NoticePanelClasses {
  box: string;
  icon: string;
}

export interface NoticeSample {
  tone: NoticeTone;
  text: string;
}
