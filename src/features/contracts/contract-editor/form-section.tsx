import type { ContractEditorSectionProps } from '../../../common/types/features/contracts/contract-editor';

export function Section({ title, children }: ContractEditorSectionProps) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-body font-semibold text-text">{title}</h3>
      {children}
    </section>
  );
}
