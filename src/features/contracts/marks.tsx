import { Fragment, memo } from 'react';
import type { ContractMarkText, MarksProps } from '@/common/types/features/contracts/marks';
import type { ContractListRow } from '@/common/types/features/contracts/rows';
import type { SliceEdge } from '@/common/types/features/contracts/slice';
import type { Translate } from '@/common/types/features/contracts/translate';
import { getEdgeType } from '@/model/registry';
import { Icon } from '@/ui/components/icon';
import { joinClassNames } from '@/ui/components/styles';
import { isSameValue } from './same-value';

/** A warning mark: what is heard is what is seen. */
function warningMark(key: string, text: string): ContractMarkText {
  return { key, text, a11y: text, tone: 'warning', icon: 'warning' };
}

/** Marks are words, not only colour, so they reach those who do not see the colour. */
export function marksOf(row: ContractListRow, edge: SliceEdge, t: Translate): ContractMarkText[] {
  const { flags } = row.description;
  const out: ContractMarkText[] = [];

  if (row.hasDuplicateId) {
    out.push(warningMark('duplicate', t('mark.duplicateId')));
  } else if (flags.isUnknownForm) {
    const text = t('mark.unknownForm');

    out.push({ key: 'unknown', text, a11y: text, tone: 'faint', icon: null });
  }

  if (flags.isIncomplete) {
    out.push({
      key: 'incomplete',
      text: t('mark.incomplete'),
      a11y: t('mark.incompleteA11y'),
      tone: 'faint',
      icon: 'incomplete',
    });
  }

  if (flags.hasFormMismatch && row.read.isKnown) {
    const text = t('mark.formMismatch', {
      form: getEdgeType(row.read.contract.form).label,
      type: getEdgeType(edge.type).label,
    });

    out.push(warningMark('mismatch', text));
  }

  if (flags.hasBrokenExample) {
    out.push(warningMark('json', t('mark.exampleNotJson')));
  }

  return out;
}

export function rowMarks(row: ContractListRow, edge: SliceEdge, t: Translate): ContractMarkText[] {
  const out = marksOf(row, edge, t);
  const count = row.description.warnings.length + (row.isDuplicateMessage ? 1 : 0);

  if (count > 0) {
    out.push(warningMark('warnings', t('warningCount', { count })));
  }

  return out;
}

export const Marks = memo(function Marks({ marks }: MarksProps) {
  return (
    <>
      {marks.map((mark) => (
        // Without the space the visible text runs into the title ("Emptyunknown form").
        <Fragment key={mark.key}>
          {' '}
          <span
            title={mark.a11y}
            data-mark={mark.key}
            className={joinClassNames(
              'inline-flex shrink-0 items-center gap-1 text-caption whitespace-nowrap',
              mark.tone === 'warning' ? 'text-warning' : 'text-faint',
            )}
          >
            {mark.icon ? <Icon name={mark.icon} size="xs" aria-hidden="true" /> : null}
            <span aria-hidden={mark.a11y === mark.text ? undefined : 'true'}>{mark.text}</span>
            {mark.a11y === mark.text ? null : <span className="sr-only">{mark.a11y}</span>}
          </span>
        </Fragment>
      ))}
    </>
  );
}, isSameValue);
