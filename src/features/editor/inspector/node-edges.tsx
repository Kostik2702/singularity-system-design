import { NODE_EDGE_DIRECTION } from '../../../common/constants/features/node-edge-direction';
import { EDGE_ARROWS } from '../../../common/constants/model/edge-arrows';
import type {
  NodeEdgeDirection,
  NodeEdgesProps,
} from '../../../common/types/features/editor/node-panel';
import type { SchemaEdge } from '../../../common/types/model/schema/schema';
import { useTranslation } from '../../../i18n';
import { getEdgeType } from '../../../model/registry';
import { ListItem } from '../../../ui/components/list-item';
import { linksOf, otherEndOf } from './edge-ends';

function directionOf(edge: SchemaEdge, nodeId: string): NodeEdgeDirection {
  if (getEdgeType(edge.type).arrows === EDGE_ARROWS.both) {
    return NODE_EDGE_DIRECTION.both;
  }

  return edge.from.node === nodeId ? NODE_EDGE_DIRECTION.outgoing : NODE_EDGE_DIRECTION.incoming;
}

export function NodeEdges({ schema, node, onSelect }: NodeEdgesProps) {
  const { t } = useTranslation();
  const edges = linksOf(schema.edges, node.id);

  return (
    <section className="flex flex-col gap-0.5 border-t border-border pt-3">
      <h3 className="mb-1 text-caption font-semibold text-muted">
        {t('editor.inspector.nodeEdges')}
      </h3>
      {edges.length === 0 ? (
        <p data-testid="inspector-no-edges" className="m-0 text-caption text-faint">
          {t('editor.inspector.noEdges')}
        </p>
      ) : null}
      {edges.map((edge) => {
        const otherId = otherEndOf(edge, node.id);
        const other = schema.nodes.find((candidate) => candidate.id === otherId);
        const direction = directionOf(edge, node.id);

        return (
          <ListItem
            key={edge.id}
            data-testid="inspector-edge-row"
            data-edge-id={edge.id}
            data-direction={direction}
            className="justify-between"
            onClick={() => onSelect({ nodes: [], edges: [edge.id] })}
          >
            <span className="truncate">{other?.name ?? otherId}</span>
            <span className="shrink-0 font-mono text-mono text-muted">
              {getEdgeType(edge.type).label}, {t(`editor.inspector.direction.${direction}`)}
            </span>
          </ListItem>
        );
      })}
    </section>
  );
}
