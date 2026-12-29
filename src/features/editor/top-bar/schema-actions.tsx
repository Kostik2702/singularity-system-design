import type {
  TopBarSchemaAbsent,
  TopBarSchemaProps,
} from '../../../common/types/features/editor/top-bar';
import { SHORTCUT_ACTION } from '../../../common/constants/features/shortcut-action';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Tooltip } from '../../../ui/components/tooltip';
import { ariaKeyShortcuts, withShortcut } from '../screen/shortcut-label';
import { historyButton } from './history-button';

export function SchemaActions(props: TopBarSchemaProps | TopBarSchemaAbsent) {
  const { t } = useTranslation();

  if (props.schemaName === undefined) {
    return null;
  }

  const undoButton = historyButton({
    canStep: props.canUndo,
    hint: props.undoHint,
    isHeld: props.historyHeld,
    onStep: props.onUndo,
  });
  const redoButton = historyButton({
    canStep: props.canRedo,
    hint: props.redoHint,
    isHeld: props.historyHeld,
    onStep: props.onRedo,
  });

  return (
    <>
      <Tooltip
        content={props.undoHint ?? withShortcut(t('editor.topBar.undo'), SHORTCUT_ACTION.undo)}
      >
        <IconButton
          icon="undo"
          aria-label={t('editor.topBar.undo')}
          aria-keyshortcuts={ariaKeyShortcuts(SHORTCUT_ACTION.undo)}
          data-testid="btn-undo"
          {...undoButton}
        />
      </Tooltip>
      <Tooltip
        content={props.redoHint ?? withShortcut(t('editor.topBar.redo'), SHORTCUT_ACTION.redo)}
      >
        <IconButton
          icon="redo"
          aria-label={t('editor.topBar.redo')}
          aria-keyshortcuts={ariaKeyShortcuts(SHORTCUT_ACTION.redo)}
          data-testid="btn-redo"
          {...redoButton}
        />
      </Tooltip>
      <Tooltip content={withShortcut(t('common.save'), SHORTCUT_ACTION.save)}>
        <Button
          data-testid="btn-save"
          aria-keyshortcuts={ariaKeyShortcuts(SHORTCUT_ACTION.save)}
          onClick={props.onSave}
        >
          <Icon name="save" />
          {t('common.save')}
        </Button>
      </Tooltip>
      <Button
        variant="primary"
        className="font-semibold"
        data-testid="btn-export"
        onClick={props.onExport}
      >
        <Icon name="export" />
        {t('editor.topBar.export')}
      </Button>
    </>
  );
}
