import { useMemo } from 'react';
import type { FieldViewProps } from '@/common/types/features/contracts/edit/edit-fields';
import { Notice } from '@/ui/components/notice';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit/edit-context';
import { getAt, isJsonText, textOf } from '@/features/contracts/edit/edit-support';
import { AreaField } from './area-field';

const EXAMPLE_ROWS = 4;

/** The example is stored as typed: the "not JSON" warning does not block. */
export function ExampleField({ path, label }: Pick<FieldViewProps, 'path' | 'label'>) {
  const text = useEditSelect((data) => textOf(getAt(data.raw, path)));
  const { t } = useEditCommands();
  const isNotJson = useMemo(() => text.trim() !== '' && !isJsonText(text), [text]);

  return (
    <div className="flex flex-col gap-1">
      <AreaField path={path} label={label} isMonospace rows={EXAMPLE_ROWS} />
      {isNotJson ? (
        <Notice view="inline" tone="warning">
          {t('warn.notJson')}
        </Notice>
      ) : null}
    </div>
  );
}
