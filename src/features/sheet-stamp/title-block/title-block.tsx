import type { TitleBlockProps } from '@/common/types/features/sheet-stamp/title-block';
import { DATE_STYLE } from '@/common/constants/i18n/date-style';
import { formatDate, useTranslation } from '@/i18n';
import { StampCell } from './stamp-cell';

/** Width of the stamp in px: the `w-80` of `TitleBlock`. */
export const STAMP_WIDTH = 320;
/** Distance from the stamp to the right and bottom edge of the sheet in px: the `right-4 bottom-4` of `TitleBlock`. */
export const STAMP_INSET = 16;

/** The date in the language of the interface; a value that is not a date shows a dash. */
export function formatModified(iso: string, language: string): string {
  return formatDate(iso, { language, dateStyle: DATE_STYLE.long, fallback: '—' });
}

/** The stamp in the lower right corner of the sheet. */
export function TitleBlock({
  projectName,
  schemaName,
  index,
  total,
  modified,
  ref,
}: TitleBlockProps) {
  const { t, i18n } = useTranslation();

  return (
    <dl
      ref={ref}
      data-testid="title-block"
      className="pointer-events-none absolute right-4 bottom-4 z-10 m-0 grid w-80 grid-cols-2 border border-edge bg-panel"
    >
      <StampCell
        label={t('editor.titleBlock.project')}
        value={projectName}
        testId="title-block-project"
        className="border-r"
      />
      <StampCell
        label={t('editor.titleBlock.sheet')}
        value={t('editor.titleBlock.sheetOf', { current: index, total })}
        testId="title-block-sheet"
        className=""
      />
      <StampCell
        label={t('editor.titleBlock.diagram')}
        value={schemaName}
        testId="title-block-schema"
        className="border-t border-r"
      />
      <StampCell
        label={t('editor.titleBlock.modified')}
        value={formatModified(modified, i18n.language)}
        testId="title-block-modified"
        className="border-t"
      />
    </dl>
  );
}
