import { memo } from 'react';
import type { LaneProps } from '@/common/types/features/contracts/contract-detail';
import { getNodeType } from '@/model/registry';
import { TypeTile } from '@/ui/components/type-tile';
import { isSameValue } from '@/features/contracts/same-value';

export const Lane = memo(function Lane({ end, role, t }: LaneProps) {
  const nodeType = getNodeType(end.type);

  return (
    <>
      <TypeTile colorToken={nodeType.colorToken} icon={nodeType.icon} size="sm" />
      <span className="max-w-full truncate text-body font-semibold text-text">{end.name}</span>
      <span className="text-caption text-faint">{t(`role.${role}`)}</span>
    </>
  );
}, isSameValue);
