import { useId } from 'react';
import type { PersistenceStatus } from '../../../editor';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Switch } from '../../../ui/components/switch';

export interface StatusBarProps {
  saveState: PersistenceStatus;
  autosave: boolean;
  onToggleAutosave(): void;
  nodeCount: number;
  edgeCount: number;
  zoomPercent: number;
  /** False at the end of the zoom range: the button of that direction is off. */
  canZoomIn: boolean;
  canZoomOut: boolean;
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

/** With autosave on, a change waiting for its write is "saving", not "unsaved": the write starts by itself. */
function saveKey(saveState: PersistenceStatus, autosave: boolean) {
  return saveTextKey[saveState === 'dirty' && autosave ? 'saving' : saveState];
}

export function StatusBar({
  saveState,
  autosave,
  onToggleAutosave,
  nodeCount,
  edgeCount,
  zoomPercent,
  canZoomIn,
  canZoomOut,
  onZoomIn,
  onZoomOut,
  onFit,
}: StatusBarProps) {
  const { t } = useTranslation();
  const autosaveId = useId();
  // "Unsaved" is the one state that waits for the person: it gets a mark besides the colour
  const needsSave = saveState === 'dirty' && !autosave;
  return (
    <footer className="flex min-h-7 flex-wrap items-center gap-4 border-t border-border bg-panel px-3 text-caption text-muted">
      <span
        role="status"
        data-testid="save-status"
        data-state={saveState}
        className={`inline-flex items-center gap-2${saveState === 'error' ? ' text-danger' : ''}${needsSave ? ' text-accent' : ''}`}
      >
        {saveState === 'saved' && <Icon name="check" size="xs" className="text-success" />}
        {needsSave && <Icon name="edit" size="xs" />}
        {t(saveKey(saveState, autosave))}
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
      <span data-testid="box-select-hint">{t('editor.status.boxSelectHint')}</span>
      <div className="flex-1" />
      <div className="flex items-center gap-1">
        <IconButton
          icon="minus"
          size={24}
          aria-label={t('editor.status.zoomOut')}
          data-testid="zoom-out"
          radius="sm"
          disabled={!canZoomOut}
          onClick={onZoomOut}
        />
        <span data-testid="zoom-level" className="min-w-10 text-center text-text">
          {Math.round(zoomPercent)}%
        </span>
        <IconButton
          icon="plus"
          size={24}
          aria-label={t('editor.status.zoomIn')}
          data-testid="zoom-in"
          radius="sm"
          disabled={!canZoomIn}
          onClick={onZoomIn}
        />
        <Button variant="quiet" size="xs" radius="sm" onClick={onFit}>
          {t('editor.status.fitView')}
        </Button>
      </div>
    </footer>
  );
}
