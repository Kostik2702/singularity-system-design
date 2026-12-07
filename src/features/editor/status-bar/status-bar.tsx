import { useId } from 'react';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Switch } from '../../../ui/components/switch';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

export interface StatusBarProps {
  saveState: SaveState;
  autosave: boolean;
  onToggleAutosave(): void;
  nodeCount: number;
  edgeCount: number;
  zoomPercent: number;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
}

const saveTextKey = {
  saved: 'editor.status.saved',
  dirty: 'editor.status.unsaved',
  saving: 'editor.status.saving',
  error: 'editor.status.saveError',
} as const;

// Кнопки масштаба компактнее обычных (24 вместо 30) и с малым радиусом, как на макете.
const zoomButtonClass = 'rounded-sm!';

export function StatusBar({
  saveState,
  autosave,
  onToggleAutosave,
  nodeCount,
  edgeCount,
  zoomPercent,
  onZoomIn,
  onZoomOut,
  onFit,
}: StatusBarProps) {
  const { t } = useTranslation();
  const autosaveId = useId();
  return (
    <footer className="flex min-h-7 flex-wrap items-center gap-4 border-t border-border bg-panel px-3 text-caption text-muted">
      <span
        role="status"
        data-testid="save-status"
        data-state={saveState}
        className={`inline-flex items-center gap-2${saveState === 'error' ? ' text-danger' : ''}`}
      >
        {saveState === 'saved' && <Icon name="check" className="size-3! text-success" />}
        {t(saveTextKey[saveState])}
      </span>
      <span className="inline-flex items-center gap-2">
        <label htmlFor={autosaveId}>{t('editor.status.autosave')}</label>
        <Switch
          id={autosaveId}
          size="sm"
          data-testid="autosave-switch"
          checked={autosave}
          onCheckedChange={() => onToggleAutosave()}
        />
      </span>
      <span data-testid="node-count">{t('count.nodes', { count: nodeCount })}</span>
      <span data-testid="edge-count">{t('count.edges', { count: edgeCount })}</span>
      <div className="flex-1" />
      <div className="flex items-center gap-1">
        <IconButton
          icon="minus"
          size={24}
          aria-label={t('editor.status.zoomOut')}
          className={zoomButtonClass}
          onClick={onZoomOut}
        />
        <span data-testid="zoom-level" className="min-w-10 text-center text-text">
          {Math.round(zoomPercent)}%
        </span>
        <IconButton
          icon="plus"
          size={24}
          aria-label={t('editor.status.zoomIn')}
          className={zoomButtonClass}
          onClick={onZoomIn}
        />
        <Button
          variant="quiet"
          className={`h-control-xs! px-2! text-caption! ${zoomButtonClass}`}
          onClick={onFit}
        >
          {t('editor.status.fitView')}
        </Button>
      </div>
    </footer>
  );
}
