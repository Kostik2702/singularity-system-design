import type { ChainEntryProps } from '@/common/types/features/editor/inspector/contracts-entry';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { Tag } from '@/ui/components/tag';

export function ChainEntry({ entry, blocked, onOpen }: ChainEntryProps) {
  const { t } = useTranslation();
  const { first, second, queue } = entry.names;
  const isBlocked = blocked !== null;
  const chainLabel = isBlocked
    ? t('contracts.entryChainBlocked', { a: first, b: second, queue })
    : t('contracts.entryChain', { a: first, b: second, queue });

  return (
    <div className="flex flex-col gap-1.5">
      <Button
        data-testid="contracts-entry"
        aria-label={chainLabel}
        title={isBlocked ? chainLabel : undefined}
        className="h-auto w-full justify-start py-2 text-left"
        onClick={() => onOpen(entry.selection)}
      >
        <Icon name="contracts" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{t('contracts.entryLabel')}</span>{' '}
          <span aria-hidden="true" className="truncate text-caption text-muted">
            {t('contracts.selectionChain', { a: first, b: second, queue })}
          </span>
        </span>
        {isBlocked && (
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
