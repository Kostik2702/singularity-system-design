import type { ReactElement, ReactNode } from 'react';

export interface DialogProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Focus returns to it after the window closes. */
  trigger?: ReactElement;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /**
   * For a long list: only the body scrolls and the window stays off the screen edges; a low window
   * scrolls as a whole. Not for a body under 80px: it would leave empty space.
   */
  isBodyScrollable?: boolean;
  /** A closing button is wrapped in `DialogClose`. */
  actions?: ReactNode;
  /**
   * Gallery only: drawn in place, without portal, overlay or focus trap. Shown while `open` (or
   * `defaultOpen`) is true; Radix does not handle Esc or focus.
   */
  isInline?: boolean;
  /** `md` is 384px wide (default), `lg` 600px; a narrow screen shrinks the window to fit. */
  size?: 'md' | 'lg';
  /** Put on the panel itself. */
  'data-testid'?: string;
}

/** Focus handling of a window without a `trigger`. */
export interface DialogFocus {
  rememberOpener(): void;
  returnToOpener(event: Event): void;
}

export interface DialogWindowParts {
  /** The classes of the panel. */
  panel: string;
  content: ReactNode;
  ids: DialogIds;
}

export interface DialogIds {
  titleId: string;
  descriptionId: string;
}
