import { useMemo } from 'react';
import type { FieldViewProps } from '@/common/types/features/contracts/edit-fields';
import { Notice } from '@/ui/components/notice';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit-context';
import { getAt, isJsonText, str } from '@/features/contracts/edit-support';
import { AreaField } from './area-field';

const EXAMPLE_ROWS = 4;

/** Пример: текст как введён; предупреждение «пример - не JSON» не блокирует (FR-16). */
export function ExampleField({ path, label }: Pick<FieldViewProps, 'path' | 'label'>) {
  const text = useEditSelect((data) => str(getAt(data.raw, path)));
  const { t } = useEditCommands();
  const isNotJson = useMemo(() => text.trim() !== '' && !isJsonText(text), [text]);

  return (
    <div className="flex flex-col gap-1">
      <AreaField path={path} label={label} mono rows={EXAMPLE_ROWS} />
      {isNotJson ? (
        <Notice view="inline" tone="warning">
          {t('warn.notJson')}
        </Notice>
      ) : null}
    </div>
  );
}
