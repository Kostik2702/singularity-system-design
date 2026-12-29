import type { ContractGroupProps } from '@/common/types/features/contracts/contract-list';
import { ContractRow } from '@/features/contracts/contract-row';

export function Group({ group, label, edge, t, onOpen, actionsOf }: ContractGroupProps) {
  const list = (
    <ul aria-label={label ?? undefined} className="m-0 flex list-none flex-col gap-1 p-0">
      {group.rows.map((row) => (
        <ContractRow
          key={row.key}
          row={row}
          edge={edge}
          t={t}
          onOpen={() => onOpen(row)}
          actions={actionsOf?.(row, group)}
        />
      ))}
    </ul>
  );

  if (label === null) {
    return list;
  }

  return (
    <section className="flex flex-col gap-1" data-group={group.key}>
      <h3 className="flex items-baseline gap-2 text-body font-semibold text-text">
        {label}
        <span className="text-caption font-normal text-faint">{group.rows.length}</span>
      </h3>
      {list}
    </section>
  );
}
