import { Fragment, memo } from 'react';
import { getEdgeType } from '../../model/registry';
import { Icon } from '../../ui/components/icon';
import type { ListRow } from './rows';
import { sameValue } from './same-value';
import type { SliceEdge } from './slice';
import type { T } from './use-t';

export interface MarkText {
  key: string;
  /** Видимый текст; у «не заполнен» доступная подпись длиннее. */
  text: string;
  a11y: string;
  tone: 'faint' | 'warning';
  icon: 'incomplete' | 'warning' | null;
}

/** Отметки контракта (FR-15, FR-16, FR-91, FR-95): текст, а не только цвет. */
export function marksOf(row: ListRow, edge: SliceEdge, t: T): MarkText[] {
  const { flags } = row.description;
  const out: MarkText[] = [];
  const add = (
    key: string,
    text: string,
    tone: MarkText['tone'],
    icon: MarkText['icon'],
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
export function rowMarks(row: ListRow, edge: SliceEdge, t: T): MarkText[] {
  const out = marksOf(row, edge, t);
  const count = row.description.warnings.length + (row.duplicateMessage ? 1 : 0);

  if (count > 0) {
    const text = t('warningCount', { count });

    out.push({ key: 'warnings', text, a11y: text, tone: 'warning', icon: 'warning' });
  }

  return out;
}

export const Marks = memo(function Marks({ marks }: { marks: readonly MarkText[] }) {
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
