import type { ExportSuccessProps } from '../../../common/types/features/export/export-dialog';
import { useTranslation } from '../../../i18n';
import { Icon } from '../../../ui/components/icon';

export function ExportSuccess({ files, folder }: ExportSuccessProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1.5">
      <span
        data-testid="export-success"
        className="flex items-start gap-2 text-body font-semibold text-text"
      >
        <Icon name="check" className="mt-0.5 text-success" />
        <span className="min-w-0 break-all">{t('export.result.success', { path: folder })}</span>
      </span>
      <ul data-testid="export-result" className="m-0 flex list-none flex-col gap-1 p-0">
        {files.map((path) => (
          <li key={path} data-testid="export-result-file" className="font-mono text-mono break-all">
            {path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path}
          </li>
        ))}
      </ul>
    </div>
  );
}
