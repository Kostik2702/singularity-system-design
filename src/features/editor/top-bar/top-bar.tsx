import type { TFunction } from 'i18next';
import { Fragment, type ReactNode } from 'react';
import type { TrailItem } from '../../../common/types/features/contracts/contracts-screen';
import type {
  ScreenHeadingNames,
  TopBarProps,
} from '../../../common/types/features/editor/top-bar';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Tooltip } from '../../../ui/components/tooltip';
import { SchemaActions } from './schema-actions';
import { TrailCrumb } from './trail-crumb';
import { useBackButtonFocus } from './use-back-button-focus';

/** The hidden heading: the open section of the contracts, else the schema, else the project alone. */
function screenHeading(t: TFunction, names: ScreenHeadingNames): string {
  const { projectName, schemaName, trail } = names;

  if (schemaName === undefined) {
    return projectName;
  }

  if (trail.length > 1) {
    return `${t('contracts.entryLabel')}: ${trail[1]?.label ?? ''}`;
  }

  return t('editor.screen.heading', { schema: schemaName, project: projectName });
}

/** What stands after the project button: nothing, the open schema, or the path of the contracts view. */
function breadcrumbs(
  t: TFunction,
  schemaName: string | undefined,
  trail: readonly TrailItem[],
): ReactNode {
  if (schemaName === undefined) {
    return null;
  }

  if (trail.length === 0) {
    return (
      <>
        <span aria-hidden="true" className="text-faint">
          /
        </span>
        <span className="min-w-0 truncate font-semibold" title={schemaName}>
          {schemaName}
        </span>
      </>
    );
  }

  return (
    <nav aria-label={t('contracts.entryLabel')} className="flex min-w-0 items-center gap-3">
      {trail.map((item, i) => (
        <Fragment key={i}>
          <span aria-hidden="true" className="text-faint">
            /
          </span>
          <TrailCrumb item={item} isCurrent={i === trail.length - 1} />
        </Fragment>
      ))}
    </nav>
  );
}

export function TopBar(props: TopBarProps) {
  const { projectName, onOpenSettings, onBack } = props;
  const { backRef, swallowEarlyKey } = useBackButtonFocus();

  const { t } = useTranslation();
  const trail = props.trail ?? [];
  const crumbs = breadcrumbs(t, props.schemaName, trail);

  return (
    <header className="flex min-h-11 items-center gap-3 border-b border-border bg-panel px-3 py-1 text-body text-text">
      {projectName || props.schemaName !== undefined ? (
        <h1 className="sr-only">
          {screenHeading(t, { projectName, schemaName: props.schemaName, trail })}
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
      {crumbs}
      <div className="flex-1" />
      <SchemaActions {...props} />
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
