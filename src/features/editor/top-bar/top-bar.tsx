import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Tooltip } from '../../../ui/components/tooltip';

export interface TopBarProps {
  projectName: string;
  schemaName: string;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
  onSave(): void;
  onExport(): void;
  onOpenSettings(): void;
  /** Название проекта ведёт к списку проектов. */
  onBack(): void;
}

export function TopBar({
  projectName,
  schemaName,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSave,
  onExport,
  onOpenSettings,
  onBack,
}: TopBarProps) {
  const { t } = useTranslation();
  return (
    <header className="flex min-h-11 flex-wrap items-center gap-3 border-b border-border bg-panel px-3 py-1 text-body text-text">
      <Tooltip content={t('editor.topBar.backToProjects')}>
        <Button onClick={onBack} className="font-medium">
          <Icon name="folder" />
          <span>{projectName}</span>{' '}
          <span className="sr-only">{t('editor.topBar.backToProjects')}</span>
          <Icon name="chevron-down" className="size-3!" />
        </Button>
      </Tooltip>
      <span aria-hidden="true" className="text-faint">
        /
      </span>
      <span className="font-semibold">{schemaName}</span>
      <div className="flex-1" />
      <Tooltip content={t('editor.topBar.undo')}>
        <IconButton
          icon="undo"
          aria-label={t('editor.topBar.undo')}
          data-testid="btn-undo"
          disabled={!canUndo}
          onClick={onUndo}
        />
      </Tooltip>
      <Tooltip content={t('editor.topBar.redo')}>
        <IconButton
          icon="redo"
          aria-label={t('editor.topBar.redo')}
          data-testid="btn-redo"
          disabled={!canRedo}
          onClick={onRedo}
        />
      </Tooltip>
      <Button data-testid="btn-save" onClick={onSave}>
        <Icon name="save" />
        {t('common.save')}
      </Button>
      <Button
        variant="primary"
        className="font-semibold"
        data-testid="btn-export"
        onClick={onExport}
      >
        <Icon name="export" />
        {t('editor.topBar.export')}
      </Button>
      <Tooltip content={t('settings.title')}>
        <IconButton
          icon="settings"
          aria-label={t('settings.title')}
          data-testid="btn-settings"
          onClick={onOpenSettings}
        />
      </Tooltip>
    </header>
  );
}
