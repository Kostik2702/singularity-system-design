import { useTranslation } from '../../../../i18n';

export function ContractsHint() {
  const { t } = useTranslation();

  return (
    <p
      data-testid="contracts-hint"
      className="rounded-md border border-dashed border-border px-3 py-2 text-caption text-muted"
    >
      {t('contracts.unavailableHint')}
    </p>
  );
}
