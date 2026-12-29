import type { ReactNode } from 'react';
import type { FieldViewProps } from '@/common/types/features/contracts/edit-fields';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit-context';
import { WarningNotices, warningsAt } from '@/features/contracts/field-shared';

/** Проверки модели под своим полем: предупреждения, ничего не блокируют (FR-34, ОВ-16). */
export function FieldWarnings({ path }: Pick<FieldViewProps, 'path'>): ReactNode {
  const warnings = useEditSelect((data) => warningsAt(data.warnings, path));
  const { t } = useEditCommands();

  return <WarningNotices warnings={warnings} t={t} />;
}
