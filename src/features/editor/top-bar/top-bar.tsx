import { Fragment, useEffect, useRef, type KeyboardEvent } from 'react';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Tooltip } from '../../../ui/components/tooltip';
import type { TrailItem } from '../../contracts';
import { ariaKeyShortcuts, withShortcut } from '../screen/shortcut-label';

const AUTOFOCUS_GRACE_MS = 400;

/** What exists only with an open schema: its name and the buttons that act on it. */
interface TopBarSchemaProps {
  schemaName: string;
  canUndo: boolean;
  canRedo: boolean;
  /**
   * Said when the button is off only because the next step is not for this view (FR-84): the button then
   * stays focusable (`aria-disabled`) and the tooltip says why.
   */
  undoHint?: string;
  redoHint?: string;
  /** A reversal waits for the contracts: a button that has a step is dimmed and does nothing (FR-138). */
  historyHeld?: boolean;
  /** The contracts view: the path goes on after the schema, and the schema is a link back (FR-05, FR-06). */
  trail?: readonly TrailItem[];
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

/**
 * What the undo or the redo button gets from the state of the history. Off for a hint (FR-84) or a held history
 * is `aria-disabled`, not `disabled`: the button keeps the focus.
 */
function historyButton(
  canStep: boolean,
  hint: string | undefined,
  held: boolean | undefined,
  onStep: () => void,
) {
  const off = hint !== undefined || (held === true && canStep);
  return {
    disabled: !canStep && hint === undefined,
    'aria-disabled': off ? true : undefined,
    'aria-description': hint,
    className: off ? 'cursor-not-allowed opacity-50' : undefined,
    onClick: off ? undefined : onStep,
  };
}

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
  const trail = props.trail ?? [];
  return (
    <header className="flex min-h-11 items-center gap-3 border-b border-border bg-panel px-3 py-1 text-body text-text">
      {projectName || props.schemaName !== undefined ? (
        <h1 className="sr-only">
          {props.schemaName === undefined
            ? projectName
            : trail.length > 1
              ? `${t('contracts.entryLabel')}: ${trail[1]?.label ?? ''}`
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
      {props.schemaName === undefined ? null : trail.length === 0 ? (
        <>
          <span aria-hidden="true" className="text-faint">
            /
          </span>
          <span className="min-w-0 truncate font-semibold" title={props.schemaName}>
            {props.schemaName}
          </span>
        </>
      ) : (
        <nav aria-label={t('contracts.entryLabel')} className="flex min-w-0 items-center gap-3">
          {trail.map((item, i) => (
            <Fragment key={i}>
              <span aria-hidden="true" className="text-faint">
                /
              </span>
              {item.onActivate === undefined ? (
                <span
                  className={`min-w-0 truncate font-semibold${item.mono ? ' font-mono' : ''}`}
                  title={item.label}
                  aria-current={i === trail.length - 1 ? 'page' : undefined}
                >
                  {item.label}
                </span>
              ) : (
                <Button
                  variant="quiet"
                  className="min-w-0 shrink! font-semibold"
                  onClick={item.onActivate}
                >
                  <span className="min-w-0 truncate" title={item.label}>
                    {item.label}
                  </span>
                </Button>
              )}
            </Fragment>
          ))}
        </nav>
      )}
      <div className="flex-1" />
      {props.schemaName === undefined ? null : (
        <>
          <Tooltip content={props.undoHint ?? withShortcut(t('editor.topBar.undo'), 'undo')}>
            <IconButton
              icon="undo"
              aria-label={t('editor.topBar.undo')}
              aria-keyshortcuts={ariaKeyShortcuts('undo')}
              data-testid="btn-undo"
              {...historyButton(props.canUndo, props.undoHint, props.historyHeld, props.onUndo)}
            />
          </Tooltip>
          <Tooltip content={props.redoHint ?? withShortcut(t('editor.topBar.redo'), 'redo')}>
            <IconButton
              icon="redo"
              aria-label={t('editor.topBar.redo')}
              aria-keyshortcuts={ariaKeyShortcuts('redo')}
              data-testid="btn-redo"
              {...historyButton(props.canRedo, props.redoHint, props.historyHeld, props.onRedo)}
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
