import { useId } from 'react';
import type { PersistenceStatus } from '../../../common/types/editor/persistence-status';
import type { StatusBarProps } from '../../../common/types/features/editor/status-bar';
import { PERSISTENCE_STATUS } from '../../../common/constants/editor/persistence-status';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Switch } from '../../../ui/components/switch';

const saveTextKey = {
  saved: 'editor.status.saved',
  dirty: 'editor.status.unsaved',
  saving: 'editor.status.saving',
  error: 'editor.status.saveError',
} as const;

/** With autosave on, a change waiting for its write is "saving", not "unsaved": the write starts by itself. */
function saveKey(saveState: PersistenceStatus, autosave: boolean) {
  return saveTextKey[
    saveState === PERSISTENCE_STATUS.dirty && autosave ? PERSISTENCE_STATUS.saving : saveState
  ];
}

export function StatusBar(props: StatusBarProps) {
  const { saveState, autosave, onToggleAutosave, announcement } = props;
  const { t } = useTranslation();
  const autosaveId = useId();
  // "Unsaved" is the one state that waits for the person: it gets a mark besides the colour
  const needsSave = saveState === PERSISTENCE_STATUS.dirty && !autosave;

  return (
    <footer className="flex min-h-7 flex-wrap items-center gap-4 border-t border-border bg-panel px-3 text-caption text-muted">
      <span
        role="status"
        data-testid="save-status"
        data-state={saveState}
        className={`inline-flex items-center gap-2${saveState === PERSISTENCE_STATUS.error ? ' text-danger' : ''}${needsSave ? ' text-accent' : ''}`}
      >
        {saveState === PERSISTENCE_STATUS.saved && (
          <Icon name="check" size="xs" className="text-success" />
        )}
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
      {props.summary === undefined ? (
        <>
          <span data-testid="node-count">{t('count.nodes', { count: props.nodeCount })}</span>
          <span data-testid="edge-count">{t('count.edges', { count: props.edgeCount })}</span>
          <span data-testid="box-select-hint">{t('editor.status.boxSelectHint')}</span>
        </>
      ) : (
        <span data-testid="contracts-count">{props.summary}</span>
      )}
      <div className="flex-1" />
      <span role="status" data-testid="frame-status">
        {announcement}
      </span>
      {props.summary === undefined ? (
        <div className="flex items-center gap-1">
          <IconButton
            icon="minus"
            size={24}
            aria-label={t('editor.status.zoomOut')}
            data-testid="zoom-out"
            radius="sm"
            disabled={!props.canZoomOut}
            onClick={props.onZoomOut}
          />
          <span data-testid="zoom-level" className="min-w-10 text-center text-text">
            {Math.round(props.zoomPercent)}%
          </span>
          <IconButton
            icon="plus"
            size={24}
            aria-label={t('editor.status.zoomIn')}
            data-testid="zoom-in"
            radius="sm"
            disabled={!props.canZoomIn}
            onClick={props.onZoomIn}
          />
          <Button variant="quiet" size="xs" radius="sm" onClick={props.onFit}>
            {t('editor.status.fitView')}
          </Button>
        </div>
      ) : (
        <span data-testid="esc-hint">{props.escHint}</span>
      )}
    </footer>
  );
}
