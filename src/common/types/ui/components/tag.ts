import type { ComponentProps } from 'react';

export type TagTone = 'neutral' | 'success' | 'danger' | 'accent' | 'warning';

export interface TagProps extends ComponentProps<'span'> {
  tone?: TagTone;
  /** Breaks a long value without spaces (a path, a service name) inside the tag, not past its edge. */
  shouldWrap?: boolean;
}

export interface TagSample {
  tone: TagTone;
  text: string;
}
