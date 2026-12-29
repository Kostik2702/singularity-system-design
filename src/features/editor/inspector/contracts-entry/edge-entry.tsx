import type { EdgeEntryProps } from '../../../../common/types/features/editor/contracts-entry';
import { useTranslation } from '../../../../i18n';
import { Button } from '../../../../ui/components/button';
import { Icon } from '../../../../ui/components/icon';
import { Tag } from '../../../../ui/components/tag';

export function EdgeEntry({ entry, blocked, onOpen }: EdgeEntryProps) {
  const { t } = useTranslation();
  const { count } = entry;
  const isBlocked = blocked !== null;
  const label = isBlocked
    ? t('contracts.entryBlocked', { count })
    : t('contracts.entry', { count });
  const hasNoContracts = !isBlocked && count === 0;

  return (
    <Button
      data-testid="contracts-entry"
      aria-label={label}
      title={isBlocked ? label : undefined}
      className="w-full justify-start text-left"
      onClick={() => onOpen(entry.selection)}
    >
      <Icon name="contracts" />
      <span className="flex-1 font-medium">{t('contracts.entryLabel')}</span>
      <Tag
        aria-hidden="true"
        data-testid="contracts-entry-count"
        tone={blocked ?? 'neutral'}
        className={hasNoContracts ? 'text-faint' : undefined}
      >
        {isBlocked ? '!' : count}
      </Tag>
      <Icon name="chevron-right" />
    </Button>
  );
}
