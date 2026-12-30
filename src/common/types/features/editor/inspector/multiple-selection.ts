import type { InspectorProps } from './inspector';

export type MultipleSelectionProps = Pick<
  InspectorProps,
  'selection' | 'entry' | 'contractsBlocked' | 'onOpenContracts' | 'onDelete'
>;
