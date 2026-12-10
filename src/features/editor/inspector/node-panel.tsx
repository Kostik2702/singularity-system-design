import { useTranslation } from '../../../i18n';
import type { EditorSelection } from '../../../editor';
import type { SchemaEdge, SchemaNode } from '../../../model';
import type { NodePatch } from '../../../model/ops';
import { NODE_TYPES, getEdgeType, getNodeType } from '../../../model/registry';
import { ListItem } from '../../../ui/components/list-item';
import { Select } from '../../../ui/components/select';
import { AreaField, TextField, TypeFields, typeOptions } from './fields';
import type { InspectorSchema } from './inspector-view';
import { otherNodeProperties } from './other-properties';
import { Footer, Header, NodeIcon, OtherProperties } from './panel-parts';

type Direction = 'outgoing' | 'incoming' | 'both';

function directionOf(edge: SchemaEdge, nodeId: string): Direction {
  if (getEdgeType(edge.type).arrows === 'both') return 'both';
  return edge.from.node === nodeId ? 'outgoing' : 'incoming';
}

function NodeEdges({
  schema,
  node,
  onSelect,
}: {
  schema: InspectorSchema;
  node: SchemaNode;
  onSelect(selection: EditorSelection): void;
}) {
  const { t } = useTranslation();
  const edges = schema.edges.filter((e) => e.from.node === node.id || e.to.node === node.id);
  return (
    <section className="flex flex-col gap-0.5 border-t border-border pt-3">
      <h3 className="mb-1 text-caption font-semibold text-muted">
        {t('editor.inspector.nodeEdges')}
      </h3>
      {edges.map((edge) => {
        const otherId = edge.from.node === node.id ? edge.to.node : edge.from.node;
        const other = schema.nodes.find((n) => n.id === otherId);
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

export function NodePanel({
  schema,
  node,
  onUpdateNode,
  onDelete,
  onSelect,
}: {
  schema: InspectorSchema;
  node: SchemaNode;
  onUpdateNode(id: string, patch: NodePatch): void;
  onDelete(selection: EditorSelection): void;
  onSelect(selection: EditorSelection): void;
}) {
  const { t } = useTranslation();
  const def = getNodeType(node.type);
  return (
    <>
      <Header
        icon={<NodeIcon typeKey={node.type} />}
        title={node.name}
        caption={t('editor.inspector.selectedNode')}
      />
      <TextField
        label={t('editor.inspector.name')}
        testId="inspector-name"
        value={node.name}
        allowEmpty={false}
        onCommit={(name) => onUpdateNode(node.id, { name })}
      />
      <Select
        label={t('editor.inspector.type')}
        data-testid="inspector-type"
        value={node.type}
        options={typeOptions(NODE_TYPES, node.type)}
        onValueChange={(type) => onUpdateNode(node.id, { type })}
      />
      <AreaField
        label={t('editor.inspector.description')}
        testId="inspector-description"
        value={node.description ?? ''}
        onCommit={(description) => onUpdateNode(node.id, { description })}
      />
      <TypeFields
        fields={def.fields}
        props={node.props}
        onChange={(props) => onUpdateNode(node.id, { props })}
      />
      <OtherProperties
        items={otherNodeProperties(
          node,
          def.fields.map((f) => f.key),
        )}
      />
      <NodeEdges schema={schema} node={node} onSelect={onSelect} />
      <Footer
        id={node.id}
        deleteLabel={t('editor.inspector.deleteNode')}
        onDelete={() => onDelete({ nodes: [node.id], edges: [] })}
      />
    </>
  );
}
