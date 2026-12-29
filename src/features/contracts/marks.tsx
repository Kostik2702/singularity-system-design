import { Fragment, memo } from 'react';
import type { ContractMarkText } from '../../common/types/features/contracts/marks';
import type { ContractListRow } from '../../common/types/features/contracts/rows';
import type { SliceEdge } from '../../common/types/features/contracts/slice';
import type { Translate } from '../../common/types/features/contracts/translate';
import { getEdgeType } from '../../model/registry';
import { Icon } from '../../ui/components/icon';
import { sameValue } from './same-value';

/** Отметки контракта (FR-15, FR-16, FR-91, FR-95): текст, а не только цвет. */
export function marksOf(row: ContractListRow, edge: SliceEdge, t: Translate): ContractMarkText[] {
  const { flags } = row.description;
  const out: ContractMarkText[] = [];
  const add = (
    key: string,
    text: string,
    tone: ContractMarkText['tone'],
    icon: ContractMarkText['icon'],
    a11y = text,
  ) => out.push({ key, text, a11y, tone, icon });

  if (row.duplicateId) {
    add('duplicate', t('mark.duplicateId'), 'warning', 'warning');
  } else if (flags.unknownForm) {
    add('unknown', t('mark.unknownForm'), 'faint', null);
  }

  if (flags.incomplete) {
    add('incomplete', t('mark.incomplete'), 'faint', 'incomplete', t('mark.incompleteA11y'));
  }

  if (flags.formMismatch && row.read.known) {
    add(
      'mismatch',
      t('mark.formMismatch', {
        form: getEdgeType(row.read.contract.form).label,
        type: getEdgeType(edge.type).label,
      }),
      'warning',
      'warning',
    );
  }

  if (flags.exampleNotJson) {
    add('json', t('mark.exampleNotJson'), 'warning', 'warning');
  }

  return out;
}

/** Отметки строки списка: отметки контракта и счётчик предупреждений (ux.md §2.4; тексты - в детали). */
export function rowMarks(row: ContractListRow, edge: SliceEdge, t: Translate): ContractMarkText[] {
  const out = marksOf(row, edge, t);
  const count = row.description.warnings.length + (row.duplicateMessage ? 1 : 0);

  if (count > 0) {
    const text = t('warningCount', { count });

    out.push({ key: 'warnings', text, a11y: text, tone: 'warning', icon: 'warning' });
  }

  return out;
}

export const Marks = memo(function Marks({ marks }: { marks: readonly ContractMarkText[] }) {
  return (
    <>
      {marks.map((mark) => (
        // Пробел перед отметкой: без него видимый текст слипается с заголовком («Пустойunknown form»), SSD-556
        <Fragment key={mark.key}>
          {' '}
          <span
            title={mark.a11y}
            data-mark={mark.key}
            className={`inline-flex shrink-0 items-center gap-1 text-caption whitespace-nowrap ${mark.tone === 'warning' ? 'text-warning' : 'text-faint'}`}
          >
            {mark.icon ? <Icon name={mark.icon} size="xs" aria-hidden="true" /> : null}
            <span aria-hidden={mark.a11y === mark.text ? undefined : 'true'}>{mark.text}</span>
            {mark.a11y === mark.text ? null : <span className="sr-only">{mark.a11y}</span>}
          </span>
        </Fragment>
      ))}
    </>
  );
}, sameValue);
