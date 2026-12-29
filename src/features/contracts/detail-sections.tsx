import type { ReactNode } from 'react';
import type {
  DetailCodesViewProps,
  DetailExampleViewProps,
  DetailItemViewProps,
  DetailOutcomeViewProps,
  DetailSectionViewProps,
  DetailTextViewProps,
  EdgeEndNames,
  FieldsTableProps,
} from '../../common/types/features/contracts/contract-detail';
import type { MessageDirection } from '../../common/types/model/contracts/contract';
import type { DataTableRow } from '../../common/types/ui/data-table';
import { DETAIL_ITEM_KIND } from '../../common/constants/features/detail-item-kind';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { partKeys } from '../../model/contracts';
import { CodeBlock } from '../../ui/components/code-block';
import { DataTable } from '../../ui/components/data-table';
import { Icon } from '../../ui/components/icon';
import { Tag } from '../../ui/components/tag';
import { fieldName } from './detail-model';

export function SectionView({ section, t, names, ends }: DetailSectionViewProps) {
  return (
    <section data-section={section.key} className="flex flex-col gap-2">
      <h3 className="text-body font-semibold text-text">{t(section.title)}</h3>
      {section.items.map((item, i) => (
        <ItemView key={i} item={item} t={t} names={names} ends={ends} />
      ))}
    </section>
  );
}

function ItemView({ item, t, names, ends }: DetailItemViewProps): ReactNode {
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
      return <OutcomeView item={item} t={t} names={names} ends={ends} />;
  }
}

function FieldsTable({ item, t }: FieldsTableProps) {
  // id части может повториться (файл правили руками или слили), а ключ строки - нет.
  const keys = partKeys(item.fields.map((field) => field.id));
  const rows: DataTableRow[] = item.fields.map((field, i) => {
    const name = fieldName(field.name);

    return {
      key: keys[i]!,
      depth: name.depth,
      cells: {
        name: (
          <>
            {name.parent === '' ? null : <span className="text-faint">{name.parent}</span>}
            {name.leaf}
          </>
        ),
        type: field.type,
        required: field.required ? (
          <span>
            <Icon name="check" size="xs" aria-hidden="true" className="text-success" />
            <span className="sr-only">{t('field.requiredA11y')}</span>
          </span>
        ) : null,
        description: field.description ?? '',
      },
    };
  });

  return (
    <DataTable
      label={t(item.label)}
      columns={[
        { key: 'name', header: t('field.name'), mono: true },
        { key: 'type', header: t('field.type'), mono: true, width: '110px' },
        { key: 'required', header: t('field.required'), width: '64px' },
        { key: 'description', header: t('field.description'), muted: true },
      ]}
      rows={rows}
    />
  );
}

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text);

    return true;
  } catch {
    return false;
  }
};

function ExampleView({ item, t, names }: DetailExampleViewProps) {
  return (
    <div className="flex flex-col gap-1">
      <CodeBlock
        code={item.text}
        caption={t(item.caption)}
        label={isJson(item.text) ? 'json' : undefined}
        copyLabel={t('copy')}
        copyName={t('copyNamed', { label: names.get(item) ?? '' })}
        copiedLabel={t('copied')}
        copyFailedLabel={t('copyFailed')}
        codeLabel={t(item.caption)}
      />
      {isJson(item.text) ? null : (
        <span className="inline-flex items-center gap-1 text-caption text-warning">
          <Icon name="warning" size="xs" aria-hidden="true" />
          {t('mark.exampleNotJson')}
        </span>
      )}
    </div>
  );
}

function TextView({ item, t }: DetailTextViewProps) {
  return (
    <p className="m-0 text-body">
      <span className="text-caption text-faint">{t(item.label)}: </span>
      {item.mono ? (
        <Tag wrap={item.wrap}>{item.text}</Tag>
      ) : (
        <span className="whitespace-pre-wrap">{item.text}</span>
      )}
    </p>
  );
}

function CodesView({ item, t }: DetailCodesViewProps) {
  const keys = partKeys(item.rows.map((row) => row.key));

  return (
    <DataTable
      label={t('field.code')}
      columns={[
        { key: 'code', header: t('field.code'), mono: true, width: '160px' },
        { key: 'description', header: t('field.description'), muted: true },
      ]}
      rows={item.rows.map((row, i) => ({
        key: keys[i]!,
        cells: {
          code: row.code.trim() === '' ? null : <Tag tone="danger">{row.code}</Tag>,
          description: row.description,
        },
      }))}
    />
  );
}

/** Стороны сообщения по направлению относительно стрелки связи. */
function directionText(direction: MessageDirection, ends: EdgeEndNames): string {
  return direction === MESSAGE_DIRECTION.forward
    ? `${ends.from} → ${ends.to}`
    : `${ends.to} → ${ends.from}`;
}

function OutcomeView({ item, t, names, ends }: DetailOutcomeViewProps) {
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-2.5">
      <div className="flex items-center gap-2">
        {item.code.trim() === '' ? null : <Tag tone={item.tone}>{item.code}</Tag>}
        {item.direction === undefined ? null : (
          <span className="text-body text-muted">{directionText(item.direction, ends)}</span>
        )}
        <span className="text-body text-muted">{item.description}</span>
      </div>
      {item.items.map((inner, i) => (
        <ItemView key={i} item={inner} t={t} names={names} ends={ends} />
      ))}
    </div>
  );
}
