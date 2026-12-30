import { Fragment } from 'react';
import type { ContractListRow } from '@/common/types/features/contracts/rows';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { SequenceStep } from '@/common/types/ui/components/sequence';
import { OutcomeTags } from './outcome-tags';
import { stepLabel } from './row-texts';

export function sequenceSteps(row: ContractListRow, t: Translate): SequenceStep[] {
  return row.steps.map((step, i) => ({
    key: step.key,
    from: step.from,
    to: step.to,
    isDashed: step.isDashed,
    // A caption can be cut off: the tooltip holds it in full, or all the tags of an outcome arrow.
    title: step.tags.length > 0 ? step.tags.map((tag) => tag.text).join(', ') : stepLabel(step, t),
    // Without the space the captions of the steps run together ("publishesreads", "/login200").
    label: (
      <Fragment>
        {i > 0 ? ' ' : null}
        {step.tags.length > 0 ? <OutcomeTags step={step} t={t} /> : stepLabel(step, t)}
      </Fragment>
    ),
  }));
}
