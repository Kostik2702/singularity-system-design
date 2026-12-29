import { Fragment } from 'react';
import type { ContractListRow } from '../../../common/types/features/contracts/rows';
import type { Translate } from '../../../common/types/features/contracts/translate';
import type { SequenceStep } from '../../../common/types/ui/sequence';
import { OutcomeTags } from './outcome-tags';
import { stepLabel } from './row-texts';

export function sequenceSteps(row: ContractListRow, t: Translate): SequenceStep[] {
  return row.steps.map((step, i) => ({
    key: step.key,
    from: step.from,
    to: step.to,
    dashed: step.dashed,
    // подсказка у обрезанной подписи (FR-17): полный текст, у стрелки исходов - все метки
    title: step.tags.length > 0 ? step.tags.map((tag) => tag.text).join(', ') : stepLabel(step, t),
    // Пробел между шагами: без него подписи слипаются («publishesreads», «/login200») - SSD-556
    label: (
      <Fragment>
        {i > 0 ? ' ' : null}
        {step.tags.length > 0 ? <OutcomeTags step={step} t={t} /> : stepLabel(step, t)}
      </Fragment>
    ),
  }));
}
