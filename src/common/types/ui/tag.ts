import type { ComponentProps } from 'react';

export type TagTone = 'neutral' | 'success' | 'danger' | 'accent' | 'warning';

export interface TagProps extends ComponentProps<'span'> {
  tone?: TagTone;
  /** Длинное значение без пробелов (путь, имя сервиса) переносится внутри метки, а не выходит за край. */
  wrap?: boolean;
}

/** A tone and its text, as the gallery shows them. */
export interface TagSample {
  tone: TagTone;
  text: string;
}
