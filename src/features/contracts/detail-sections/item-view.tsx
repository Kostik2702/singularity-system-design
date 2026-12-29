import type { ReactNode } from 'react';
import type { DetailItemViewProps } from '../../../common/types/features/contracts/contract-detail';
import { DETAIL_ITEM_KIND } from '../../../common/constants/features/detail-item-kind';
import { CodesView } from './codes-view';
import { ExampleView } from './example-view';
import { FieldsTable } from './fields-table';
import { OutcomeView } from './outcome-view';
import { TextView } from './text-view';

export function ItemView({ item, t, names, ends }: DetailItemViewProps): ReactNode {
  switch (item.kind) {
    case DETAIL_ITEM_KIND.fields:
      return (
        <div className="flex flex-col gap-1">
          <h4 className="text-caption font-semibold text-muted">{t(item.label)}</h4>
          <FieldsTable item={item} t={t} />
        </div>
      );
    case DETAIL_ITEM_KIND.example:
      return <ExampleView item={item} t={t} names={names} />;
    case DETAIL_ITEM_KIND.text:
      return <TextView item={item} t={t} />;
    case DETAIL_ITEM_KIND.codes:
      return <CodesView item={item} t={t} />;
    case DETAIL_ITEM_KIND.outcome:
      return (
        <OutcomeView item={item} ends={ends}>
          {item.items.map((inner, i) => (
            <ItemView key={i} item={inner} t={t} names={names} ends={ends} />
          ))}
        </OutcomeView>
      );
  }
}
