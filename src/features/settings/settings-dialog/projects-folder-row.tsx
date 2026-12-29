import type { ProjectsFolderRowProps } from '../../../common/types/features/settings/settings-dialog';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { labelledRowClass } from '../../../ui/components/styles';

export function ProjectsFolderRow({ projectsRoot, onChange }: ProjectsFolderRowProps) {
  const { t } = useTranslation();

  return (
    <div className={`${labelledRowClass} items-center`}>
      <span className="text-caption text-muted">{t('settings.projectsFolder')}</span>
      <div className="flex items-center justify-between gap-3">
        <code
          className="min-w-0 break-all font-mono text-caption"
          data-testid="settings-projects-folder"
        >
          {projectsRoot}
        </code>
        <Button data-testid="settings-change-folder" onClick={onChange}>
          {t('common.changeFolder')}
        </Button>
      </div>
    </div>
  );
}
