import type { ExportScopeProps } from '../../../common/types/features/export/export-dialog';
import type { ExportScope } from '../../../common/types/features/export/export-files';
import { EXPORT_SCOPE } from '../../../common/constants/features/export-scope';
import { useTranslation } from '../../../i18n';
import { SegmentedControl } from '../../../ui/components/segmented';
import { labelClass } from './label-class';

const SCOPES: ExportScope[] = [EXPORT_SCOPE.currentDiagram, EXPORT_SCOPE.wholeProject];

export function ScopeField({ value, disabled, onChange }: ExportScopeProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1.5">
      <span id="export-scope-label" className={labelClass}>
        {t('export.scope.title')}
      </span>
      <SegmentedControl
        data-testid="export-scope"
        aria-labelledby="export-scope-label"
        className="self-start"
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        options={SCOPES.map((scope) => ({ value: scope, label: t(`export.scope.${scope}`) }))}
      />
    </div>
  );
}
