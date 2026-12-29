import type { NodeIconProps } from '../../../../common/types/features/editor/panel-parts';
import { getNodeType } from '../../../../model/registry';
import { TypeTile } from '../../../../ui/components/type-tile';

export function NodeIcon({ typeKey }: NodeIconProps) {
  const { icon, colorToken } = getNodeType(typeKey);

  return <TypeTile colorToken={colorToken} icon={icon} size="md" />;
}
