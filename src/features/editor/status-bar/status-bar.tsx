import { useId } from 'react';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';
import type { StatusBarProps } from '@/common/types/features/editor/status-bar';
import { PERSISTENCE_STATUS } from '@/common/constants/editor/persistence-status';
import { useTranslation } from '@/i18n';
import { Icon } from '@/ui/components/icon';
import { joinClassNames } from '@/ui/components/styles';
import { Switch } from '@/ui/components/switch';
import { BarActions } from './bar-actions';
import { BarCounts } from './bar-counts';

const saveTextKey = {
  saved: 'editor.status.saved',
  dirty: 'editor.status.unsaved',
  saving: 'editor.status.saving',
  error: 'editor.status.saveError',
} as const;

/**
 * With autosave on, a change waiting for its write is "saving", not "unsaved": the write starts by
 * itself.
 */
function saveKey(saveState: PersistenceStatus, isAutosaveOn: boolean) {
  return saveTextKey[
    saveState === PERSISTENCE_STATUS.dirty && isAutosaveOn ? PERSISTENCE_STATUS.saving : saveState
  ];
}

export function StatusBar(props: StatusBarProps) {
  const { saveState, isAutosaveOn, onToggleAutosave, announcement } = props;
  const { t } = useTranslation();
  const autosaveId = useId();
  // "Unsaved" is the one state that waits for the person: it gets a mark besides the colour
  const shouldSave = saveState === PERSISTENCE_STATUS.dirty && !isAutosaveOn;

  return (
    <footer className="flex min-h-7 flex-wrap items-center gap-4 border-t border-border bg-panel px-3 text-caption text-muted">
      <span
        role="status"
        data-testid="save-status"
        data-state={saveState}
        className={joinClassNames(
          'inline-flex items-center gap-2',
          saveState === PERSISTENCE_STATUS.error && 'text-danger',
          shouldSave && 'text-accent',
        )}
      >
        {saveState === PERSISTENCE_STATUS.saved && (
          <Icon name="check" size="xs" className="text-success" />
        )}
        {shouldSave && <Icon name="edit" size="xs" />}
        {t(saveKey(saveState, isAutosaveOn))}
      </span>
      <span className="inline-flex items-center gap-2">
        <label htmlFor={autosaveId}>{t('editor.status.autosave')}</label>
        <Switch
          id={autosaveId}
          size="sm"
          data-testid="autosave-switch"
          checked={isAutosaveOn}
          onCheckedChange={() => onToggleAutosave()}
        />
      </span>
      <BarCounts {...props} />
      <div className="flex-1" />
      <span role="status" data-testid="frame-status">
        {announcement}
      </span>
      <BarActions {...props} />
    </footer>
  );
}
