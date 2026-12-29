import type { ReactNode } from 'react';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { COPY_FEEDBACK } from '@/common/constants/ui/copy-feedback';

export interface CodeBlockProps {
  /** Текст примера; показывается как есть, без подсветки. */
  code: string;
  /** Подпись над примером. */
  caption: ReactNode;
  /** Метка рядом с подписью (например, «json»); без неё не рисуется. */
  label?: ReactNode;
  /** Подпись кнопки копирования; без неё кнопки нет. */
  copyLabel?: string;
  /** Готовое доступное имя кнопки копирования (различает несколько блоков); на время отклика снимается, имя = текст отклика. */
  copyName?: string;
  /** Копирование: по умолчанию в буфер обмена, свой обработчик получает текст примера. */
  onCopy?: (code: string) => void;
  /** Отклик об успешном копировании в буфер (~2 с вместо кнопки); без него отклика нет. */
  copiedLabel?: string;
  /** Отклик об отказе буфера обмена; без него отказ молчит. */
  copyFailedLabel?: string;
  /** Доступное имя прокручиваемой области кода; по умолчанию не задано. Задано - pre получает role=region (aria-label на generic запрещён ARIA 1.2); не задано - роли нет. */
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
