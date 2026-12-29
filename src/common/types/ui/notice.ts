import type { ReactNode } from 'react';

export type NoticeTone = 'danger' | 'warning' | 'info' | 'neutral';

export type NoticeView = 'bar' | 'inline' | 'panel';

export interface NoticeProps {
  tone?: NoticeTone;
  view?: NoticeView;
  children: ReactNode;
  /** panel: заголовок. Уровень и tabIndex задаёт вызывающий (передаёт готовый элемент). */
  title?: ReactNode;
  /** panel: слот кнопок под текстом; bar: кнопка перед «Закрыть», на узкой полосе переносится вниз. */
  actions?: ReactNode;
  /** bar: показывает кнопку «Закрыть»; нужна и dismissLabel. */
  onDismiss?: () => void;
  /** bar: доступное имя кнопки «Закрыть». */
  dismissLabel?: string;
  /** false отключает значок тона (AlertBar сохраняет прежний вид полосы без значка). */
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

/** A tone and its text, as the gallery shows them. */
export interface NoticeSample {
  tone: NoticeTone;
  text: string;
}
