import type { ContractListEmptyProps } from '../../../common/types/features/contracts/contract-list';
import { Icon } from '../../../ui/components/icon';

export function Empty({ title, text, focusOnTitle = true, children }: ContractListEmptyProps) {
  return (
    <div
      data-testid="contracts-empty"
      className="flex flex-col items-center gap-2 px-4 py-8 text-center"
    >
      <span className="grid size-control-md place-items-center rounded-md bg-accent/15 text-accent">
        <Icon name="contracts" />
      </span>
      <h2
        data-focus={focusOnTitle ? 'empty' : undefined}
        tabIndex={-1}
        className="text-title text-text outline-none"
      >
        {title}
      </h2>
      <p className="max-w-md text-body text-muted">{text}</p>
      {children}
    </div>
  );
}
