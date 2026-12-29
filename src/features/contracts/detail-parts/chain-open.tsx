import type { ChainOpenProps } from '../../../common/types/features/contracts/contract-detail';
import { Button } from '../../../ui/components/button';

/** Переходы цепочки «Открыть на связи …». */
export function ChainOpen({ actions, t }: ChainOpenProps) {
  if (actions === undefined) {
    return null;
  }

  return (
    <section data-section="chain-open" className="flex flex-wrap gap-2">
      <h3 className="sr-only">{t('section.chainOpen')}</h3>
      {actions.map((go) => (
        <Button key={go.key} onClick={go.open}>
          {go.label}
        </Button>
      ))}
    </section>
  );
}
