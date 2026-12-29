export interface ContractMarkText {
  key: string;
  /** The visible text; the accessible label of "not filled" is longer. */
  text: string;
  a11y: string;
  tone: 'faint' | 'warning';
  icon: 'incomplete' | 'warning' | null;
}

export interface MarksProps {
  marks: readonly ContractMarkText[];
}
