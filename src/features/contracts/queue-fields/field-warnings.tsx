import type { ReactNode } from 'react';
import type { FieldViewProps } from '@/common/types/features/contracts/edit-fields';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit-context';
import { WarningNotices, warningsAt } from '@/features/contracts/field-shared';

/** Model checks only warn: nothing here blocks typing or saving. */
export function FieldWarnings({ path }: Pick<FieldViewProps, 'path'>): ReactNode {
  const warnings = useEditSelect((data) => warningsAt(data.warnings, path));
  const { t } = useEditCommands();

  return <WarningNotices warnings={warnings} t={t} />;
}
