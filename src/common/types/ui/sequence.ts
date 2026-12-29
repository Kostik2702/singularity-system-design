import type { ReactNode } from 'react';

export interface SequenceLane {
  key: string;
  /** Шапка дорожки (значок, имя, роль); в режиме compact не показывается. */
  head: ReactNode;
}

export interface SequenceStep {
  key: string;
  /** Индексы дорожек: стрелка идёт от `from` к `to`; равные индексы не допускаются. */
  from: number;
  to: number;
  label: ReactNode;
  /** Всплывающая подсказка подписи (обычным текстом); только в compact, где подпись обрезается. */
  title?: string;
  /** Подпись под стрелкой (full); в compact не показывается. */
  caption?: ReactNode;
  dashed?: boolean;
  /** Текст для чтения с экрана перед подписью, например «A → B:». */
  srLabel?: string;
}

export interface SequenceProps {
  lanes: SequenceLane[];
  steps: SequenceStep[];
  /** full - деталь: шапка, линии жизни, подпись под стрелкой; compact - строка списка. */
  mode?: 'full' | 'compact';
  /** Доступное имя списка шагов. */
  label: string;
  className?: string;
}
