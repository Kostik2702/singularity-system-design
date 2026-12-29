import type { ReactElement, ReactNode } from 'react';

export interface DialogProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Открывающий элемент (кнопка): после закрытия фокус возвращается на него. */
  trigger?: ReactElement;
  title: ReactNode;
  description?: ReactNode;
  /** Тело окна. */
  children?: ReactNode;
  /**
   * Длинный список: прокручивается только тело, заголовок и кнопки на месте, окно не встаёт вплотную
   * к краям экрана. В низком окне, где телу не остаётся места, прокручивается всё окно.
   * Тело короче 80 px этим признаком не помечают: под ним осталось бы пустое место.
   */
  scrollBody?: boolean;
  /** Кнопки внизу справа; закрывающая кнопка оборачивается в DialogClose. */
  actions?: ReactNode;
  /**
   * Только для галереи: окно рисуется на месте, без портала, затемнения и ловушки фокуса.
   * Показано, пока open (или defaultOpen) истинно; Esc и фокус Radix не обрабатывает.
   */
  inline?: boolean;
  /** Ширина окна: md — 384px (по умолчанию), lg — 600px; на узком экране окно сужается до экрана. */
  size?: 'md' | 'lg';
  /** Маркер для тестов: попадает на саму панель окна. */
  'data-testid'?: string;
}

/** Что окно без Trigger делает с фокусом при открытии и закрытии. */
export interface DialogFocus {
  rememberOpener(): void;
  returnToOpener(event: Event): void;
}

/** What a window is drawn from, with a portal or in place. */
export interface DialogWindowParts {
  /** The classes of the panel. */
  panel: string;
  content: ReactNode;
  ids: DialogIds;
}

/** id заголовка и описания окна, на которые оно ссылается. */
export interface DialogIds {
  titleId: string;
  descriptionId: string;
}
