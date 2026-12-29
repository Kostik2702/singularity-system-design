import { useTranslation } from '../../../i18n';
import type { ContractSelection } from '../../../model';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { Tag } from '../../../ui/components/tag';
import type { InspectorEntry } from './inspector-view';

/** Why the entry shows "!" instead of the number: the file of the contracts could not be used in this session. */
export type EntryBlocked = 'danger' | 'warning' | null;

export interface ContractsEntryProps {
  entry: InspectorEntry;
  /** The phase of the contracts of the open schema is `blocked` (ux.md 2.5): the "!" pill instead of the number. */
  blocked?: EntryBlocked;
  onOpen(selection: ContractSelection): void;
}

/**
 * The way into the contracts view for the selection (FR-01, FR-75), or the hint why there is none (FR-04).
 * The entry is one of the few things the schema view knows about the contracts: it reads the index, never the file.
 */
export function ContractsEntry({ entry, blocked = null, onOpen }: ContractsEntryProps) {
  const { t } = useTranslation();

  if (entry.kind === 'none') {
    return null;
  }

  if (entry.kind === 'hint') {
    return (
      <p
        data-testid="contracts-hint"
        className="rounded-md border border-dashed border-border px-3 py-2 text-caption text-muted"
      >
        {t('contracts.unavailableHint')}
      </p>
    );
  }

  if (entry.kind === 'chain') {
    const { a, b, queue } = entry.names;
    const chainLabel =
      blocked === null
        ? t('contracts.entryChain', { a, b, queue })
        : t('contracts.entryChainBlocked', { a, b, queue });

    return (
      <div className="flex flex-col gap-1.5">
        <Button
          data-testid="contracts-entry"
          aria-label={chainLabel}
          title={blocked === null ? undefined : chainLabel}
          className="h-auto w-full justify-start py-2 text-left"
          onClick={() => onOpen(entry.selection)}
        >
          <Icon name="contracts" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">{t('contracts.entryLabel')}</span>{' '}
            <span aria-hidden="true" className="truncate text-caption text-muted">
              {t('contracts.selectionChain', { a, b, queue })}
            </span>
          </span>
          {blocked !== null && (
            <Tag aria-hidden="true" data-testid="contracts-entry-count" tone={blocked}>
              !
            </Tag>
          )}
          <Icon name="chevron-right" />
        </Button>
        <p className="text-caption text-muted">{t('contracts.chainNote')}</p>
      </div>
    );
  }

  const { count } = entry;
  const label =
    blocked === null ? t('contracts.entry', { count }) : t('contracts.entryBlocked', { count });

  return (
    <Button
      data-testid="contracts-entry"
      aria-label={label}
      title={blocked === null ? undefined : label}
      className="w-full justify-start text-left"
      onClick={() => onOpen(entry.selection)}
    >
      <Icon name="contracts" />
      <span className="flex-1 font-medium">{t('contracts.entryLabel')}</span>
      <Tag
        aria-hidden="true"
        data-testid="contracts-entry-count"
        tone={blocked ?? 'neutral'}
        className={blocked === null && count === 0 ? 'text-faint' : undefined}
      >
        {blocked === null ? count : '!'}
      </Tag>
      <Icon name="chevron-right" />
    </Button>
  );
}
