import type { ComponentProps } from 'react';

export type TagTone = 'neutral' | 'success' | 'danger' | 'accent' | 'warning';

export type TagProps = ComponentProps<'span'> & {
  tone?: TagTone;
  /** Длинное значение без пробелов (путь, имя сервиса) переносится внутри метки, а не выходит за край. */
  wrap?: boolean;
};
