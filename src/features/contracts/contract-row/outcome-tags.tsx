import { Fragment, memo } from 'react';
import type { OutcomeTagsProps } from '@/common/types/features/contracts/contract-row';
import { Tag } from '@/ui/components/tag';
import { sameValue } from '@/features/contracts/same-value';
import { trimTags } from '@/features/contracts/rows';

/** Метки исходов одной стрелки: первые 6 и «+N» (ux.md §2.1); полный список - в доступном имени. */
export const OutcomeTags = memo(function OutcomeTags({ step, all, t }: OutcomeTagsProps) {
  const { shown, hidden } = all ? { shown: step.tags, hidden: 0 } : trimTags(step.tags);

  return (
    <span className="inline-flex items-center gap-1.5">
      {shown.map((tag, i) => (
        // Пробел между метками: без него видимый текст слипается («200401») - SSD-556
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
}, sameValue);
