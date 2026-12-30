import { Fragment, memo } from 'react';
import type { OutcomeTagsProps } from '@/common/types/features/contracts/contract-row';
import { Tag } from '@/ui/components/tag';
import { isSameValue } from '@/features/contracts/same-value';
import { trimTags } from '@/features/contracts/rows';

export const OutcomeTags = memo(function OutcomeTags({ step, shouldShowAll, t }: OutcomeTagsProps) {
  const { shown, hidden } = shouldShowAll ? { shown: step.tags, hidden: 0 } : trimTags(step.tags);

  return (
    <span className="inline-flex items-center gap-1.5">
      {shown.map((tag, i) => (
        // Without the space the visible text of the tags runs together ("200401").
        <Fragment key={`${tag.text}-${i}`}>
          {i > 0 ? ' ' : null}
          <Tag tone={tag.tone}>{tag.text}</Tag>
        </Fragment>
      ))}
      {hidden > 0 && (
        <>
          {' '}
          <Tag title={t('outcomes.more', { count: hidden })}>{`+${hidden}`}</Tag>
        </>
      )}
    </span>
  );
}, isSameValue);
