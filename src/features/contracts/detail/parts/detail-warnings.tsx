import type { DetailWarningsProps } from '@/common/types/features/contracts/contract-detail';
import { Notice } from '@/ui/components/notice';
import { rowWarningTexts } from '@/features/contracts/detail/detail-model';

/** While editing, each warning stands under its own field instead. */
export function DetailWarnings({ row, isEditing, t }: DetailWarningsProps) {
  const texts = rowWarningTexts(row, t);

  if (isEditing || texts.length === 0) {
    return null;
  }

  return (
    <section data-section="warnings" className="flex flex-col gap-2">
      <h3 className="sr-only">{t('section.warnings')}</h3>
      {texts.map((text, i) => (
        <Notice key={`${i}-${text}`} view="inline" tone="warning">
          {text}
        </Notice>
      ))}
    </section>
  );
}
