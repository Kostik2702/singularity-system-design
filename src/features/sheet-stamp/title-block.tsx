import type { Ref } from 'react';
import { formatDate, useTranslation } from '../../i18n';

/** Width of the stamp in px: the `w-80` of `TitleBlock`. */
export const STAMP_WIDTH = 320;
/** Distance from the stamp to the right and bottom edge of the sheet in px: the `right-4 bottom-4` of `TitleBlock`. */
export const STAMP_INSET = 16;

export interface TitleBlockProps {
  projectName: string;
  schemaName: string;
  /** Position of the schema in the project, counted from 1. */
  index: number;
  total: number;
  /** ISO timestamp. */
  modified: string;
  /** The element itself, for whoever has to keep a node from under it. */
  ref?: Ref<HTMLDListElement>;
}

/** The date in the language of the interface; a value that is not a date shows a dash. */
export function formatModified(iso: string, language: string): string {
  return formatDate(iso, language, 'long', '—');
}

function Cell({
  label,
  value,
  testId,
  className,
}: {
  label: string;
  value: string;
  testId: string;
  className: string;
}) {
  return (
    <div className={`min-w-0 border-border px-2.5 py-1.5 ${className}`}>
      <dt className="text-key text-faint">{label}</dt>
      <dd data-testid={testId} title={value} className="truncate text-caption text-text">
        {value}
      </dd>
    </div>
  );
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
      <Cell
        label={t('editor.titleBlock.project')}
        value={projectName}
        testId="title-block-project"
        className="border-r"
      />
      <Cell
        label={t('editor.titleBlock.sheet')}
        value={t('editor.titleBlock.sheetOf', { current: index, total })}
        testId="title-block-sheet"
        className=""
      />
      <Cell
        label={t('editor.titleBlock.diagram')}
        value={schemaName}
        testId="title-block-schema"
        className="border-t border-r"
      />
      <Cell
        label={t('editor.titleBlock.modified')}
        value={formatModified(modified, i18n.language)}
        testId="title-block-modified"
        className="border-t"
      />
    </dl>
  );
}
