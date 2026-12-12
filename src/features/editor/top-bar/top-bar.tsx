import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Tooltip } from '../../../ui/components/tooltip';
import { ariaKeyShortcuts, withShortcut } from '../screen/shortcut-label';

const AUTOFOCUS_GRACE_MS = 400;

/** What exists only with an open schema: its name and the buttons that act on it. */
interface TopBarSchemaProps {
  schemaName: string;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
  onSave(): void;
  onExport(): void;
}

type TopBarSchemaAbsent = { [K in keyof TopBarSchemaProps]?: undefined };

export type TopBarProps = {
  /** Пустая строка, пока имя проекта неизвестно (проект читается или не прочитался). */
  projectName: string;
  onOpenSettings(): void;
  /** Название проекта ведёт к списку проектов. */
  onBack(): void;
} & (TopBarSchemaProps | TopBarSchemaAbsent);

export function TopBar(props: TopBarProps) {
  const { projectName, onOpenSettings, onBack } = props;
  const backRef = useRef<HTMLButtonElement>(null);
  const focusedAt = useRef(0);
  // A screen swap removes the focused element; the project button takes the focus over from `body`.
  useEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) {
      backRef.current?.focus();
      focusedAt.current = Date.now();
    }
  }, []);
  // The Enter that opened the project (a double press, a repeat) must not fall through to the button
  // that has just taken the focus and send the user straight back; a click and a later key still work.
  // An auto-repeat of that held Enter outlives the grace window (the repeat delay is ~0.5 s), so a
  // repeating keydown is swallowed regardless of time.
  const swallowEarlyKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (
      (event.key === 'Enter' || event.key === ' ') &&
      (event.repeat || Date.now() - focusedAt.current < AUTOFOCUS_GRACE_MS)
    )
      event.preventDefault();
  };
  const { t } = useTranslation();
  return (
    <header className="flex min-h-11 items-center gap-3 border-b border-border bg-panel px-3 py-1 text-body text-text">
      {projectName || props.schemaName !== undefined ? (
        <h1 className="sr-only">
          {props.schemaName === undefined
            ? projectName
            : t('editor.screen.heading', { schema: props.schemaName, project: projectName })}
        </h1>
      ) : null}
      <Tooltip content={t('common.backToProjects')}>
        <Button
          ref={backRef}
          onKeyDown={swallowEarlyKey}
          onKeyUp={swallowEarlyKey}
          onClick={onBack}
          className="min-w-0 shrink! font-medium"
          data-testid="btn-back"
        >
          <Icon name="arrow-left" size="xs" />
          <Icon name="folder" />
          <span className="min-w-0 truncate" title={projectName}>
            {projectName}
          </span>{' '}
          <span className="sr-only">{t('common.backToProjects')}</span>
        </Button>
      </Tooltip>
      {props.schemaName === undefined ? null : (
        <>
          <span aria-hidden="true" className="text-faint">
            /
          </span>
          <span className="min-w-0 truncate font-semibold" title={props.schemaName}>
            {props.schemaName}
          </span>
        </>
      )}
      <div className="flex-1" />
      {props.schemaName === undefined ? null : (
        <>
          <Tooltip content={withShortcut(t('editor.topBar.undo'), 'undo')}>
            <IconButton
              icon="undo"
              aria-label={t('editor.topBar.undo')}
              aria-keyshortcuts={ariaKeyShortcuts('undo')}
              data-testid="btn-undo"
              disabled={!props.canUndo}
              onClick={props.onUndo}
            />
          </Tooltip>
          <Tooltip content={withShortcut(t('editor.topBar.redo'), 'redo')}>
            <IconButton
              icon="redo"
              aria-label={t('editor.topBar.redo')}
              aria-keyshortcuts={ariaKeyShortcuts('redo')}
              data-testid="btn-redo"
              disabled={!props.canRedo}
              onClick={props.onRedo}
            />
          </Tooltip>
          <Tooltip content={withShortcut(t('common.save'), 'save')}>
            <Button
              data-testid="btn-save"
              aria-keyshortcuts={ariaKeyShortcuts('save')}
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
      )}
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
