import type { EdgeEndButtonProps } from '../../../../common/types/features/editor/panel-parts';
import { getNodeType } from '../../../../model/registry';
import { Icon } from '../../../../ui/components/icon';
import { ListItem } from '../../../../ui/components/list-item';

export function EndButton({ label, testId, schema, nodeId, onSelect }: EdgeEndButtonProps) {
  const node = schema.nodes.find((candidate) => candidate.id === nodeId);

  return (
    <div className="flex flex-col gap-1">
      <span className="text-caption text-muted">{label}</span>
      <ListItem
        data-testid={testId}
        data-node-id={nodeId}
        className="border border-border bg-field text-text"
        onClick={() => onSelect({ nodes: [nodeId], edges: [] })}
      >
        {node && <Icon name={getNodeType(node.type).icon} />}
        <span className="truncate">{node?.name ?? nodeId}</span>
      </ListItem>
    </div>
  );
}
