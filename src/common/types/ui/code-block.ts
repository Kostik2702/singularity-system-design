import type { ReactNode } from 'react';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { COPY_FEEDBACK } from '@/common/constants/ui/copy-feedback';

export interface CodeBlockProps {
  code: string;
  caption: ReactNode;
  label?: ReactNode;
  /** Without it there is no copy button. */
  copyLabel?: string;
  /**
   * Accessible name that tells several blocks apart. It is dropped while the feedback shows, so that
   * the feedback text is the name.
   */
  copyName?: string;
  /** Default: copy to the clipboard. */
  onCopy?: (code: string) => void;
  /** Shown for about 2 s instead of the button after a copy; without it there is no feedback. */
  copiedLabel?: string;
  /** Without it a refused clipboard is silent. */
  copyFailedLabel?: string;
  /** With it `pre` gets `role=region`: ARIA 1.2 forbids `aria-label` on a generic element. */
  codeLabel?: string;
  className?: string;
}

export interface CopyButtonProps {
  /** The text of the button; without it there is no button. */
  copyLabel: string | undefined;
  copyName: string | undefined;
  feedback: CopyFeedback;
  /** The answer that stands on the button instead of its text for a while. */
  message: string | null | undefined;
  onClick(): void;
}

export type CopyFeedback = ValueOf<typeof COPY_FEEDBACK> | null;
