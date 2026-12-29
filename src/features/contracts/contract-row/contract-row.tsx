import { useId } from 'react';
import type { ContractRowProps } from '@/common/types/features/contracts/contract-row';
import { Sequence } from '@/ui/components/sequence';
import { ListItem } from '@/ui/components/list-item';
import { Marks, rowMarks } from '@/features/contracts/marks';
import { rowSides } from '@/features/contracts/rows';
import { RowActionButtons } from './row-action-buttons';
import { rowAccessibleName, rowTitle, sidesText } from './row-texts';
import { sequenceSteps } from './sequence-steps';

export function ContractRow({ row, edge, t, onOpen, actions }: ContractRowProps) {
  const title = rowTitle(row, t);
  const sides = rowSides(row);
  const titleId = useId();

  return (
    <li
      data-testid="contract-row"
      data-contract-id={row.contractId}
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 76px' }}
      className="group relative list-none"
    >
      <ListItem
        size="auto"
        // the ring goes inside: content-visibility on the li clips anything outside the row
        className="focus-visible:-outline-offset-2"
        data-row-key={row.key}
        aria-label={rowAccessibleName(row, edge, t)}
        onClick={onOpen}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2" title={title}>
            <span id={titleId} className="min-w-0 truncate font-semibold text-text">
              {title}
            </span>
            <Marks marks={rowMarks(row, edge, t)} />
          </span>
          {/* Пробел между блоками: без него axe читает видимый текст слитно («LoginPOST /login») - SSD-555; стороны - SSD-563 */}{' '}
          {sides !== null && (
            <>
              <span className="truncate text-caption text-muted" title={sidesText(sides)}>
                {sidesText(sides)}
              </span>{' '}
            </>
          )}
          <span aria-hidden="true" className="block">
            <Sequence
              mode="compact"
              label={title}
              lanes={row.lanes.map((lane) => ({ key: lane.id, head: null }))}
              steps={sequenceSteps(row, t)}
            />
          </span>
        </span>
      </ListItem>
      {actions !== undefined && <RowActionButtons actions={actions} titleId={titleId} t={t} />}
    </li>
  );
}
