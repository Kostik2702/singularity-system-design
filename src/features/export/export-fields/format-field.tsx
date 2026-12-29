import type { ExportFormatProps } from '../../../common/types/features/export/export-dialog';
import type { ExportFormat } from '../../../common/types/features/export/export-files';
import { EXPORT_FORMAT } from '../../../common/constants/features/export-format';
import { useTranslation } from '../../../i18n';
import { RadioCard } from '../../../ui/components/radio-card';
import { labelClass } from './label-class';

const FORMATS: ExportFormat[] = [EXPORT_FORMAT.markdown, EXPORT_FORMAT.png, EXPORT_FORMAT.svg];

export function FormatField({ value, disabled, onChange }: ExportFormatProps) {
  const { t } = useTranslation();

  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
      <legend className={`${labelClass} mb-1.5 p-0`}>{t('export.format.title')}</legend>
      <RadioCard
        aria-label={t('export.format.title')}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        options={FORMATS.map((format) => ({
          value: format,
          title: t(`export.format.${format}.title`),
          description: t(`export.format.${format}.hint`),
          'data-testid': `export-format-${format}`,
        }))}
      />
    </fieldset>
  );
}
