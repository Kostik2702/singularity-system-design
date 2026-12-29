export interface ContractMarkText {
  key: string;
  /** Видимый текст; у «не заполнен» доступная подпись длиннее. */
  text: string;
  a11y: string;
  tone: 'faint' | 'warning';
  icon: 'incomplete' | 'warning' | null;
}

export interface MarksProps {
  marks: readonly ContractMarkText[];
}
