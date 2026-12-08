import { useState } from 'react';
import { useTranslation } from '../../../i18n';
import type { EditorSelection } from '../../../editor';
import type { SchemaEdge, SchemaNode } from '../../../model';
import type { EdgePatch, NodePatch } from '../../../model/ops';
import { EDGE_TYPES, NODE_TYPES, getEdgeType, getNodeType } from '../../../model/registry';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { Input } from '../../../ui/components/input';
import { ListItem } from '../../../ui/components/list-item';
import { Select, type SelectOption } from '../../../ui/components/select';
import { Textarea } from '../../../ui/components/textarea';
import type { InspectorSchema } from './inspector-view';
import { otherEdgeProperties, otherNodeProperties, type OtherProperty } from './other-properties';

export interface InspectorProps {
  /** Только узлы и связи: панель не читает раскладку, и ей достаточно среза схемы. */
  schema: InspectorSchema;
  selection: EditorSelection;
  /** Патч содержит только изменённые поля; `props` приходит целиком (старые значения плюс правка). */
  onUpdateNode(id: string, patch: NodePatch): void;
  onUpdateEdge(id: string, patch: EdgePatch): void;
  /** Удаляет всё выделение: один узел, одну связь или несколько элементов. */
  onDelete(selection: EditorSelection): void;
  onSelect(selection: EditorSelection): void;
  /** Возвращает связь к автомаршруту (один шаг истории); кнопка есть только у связи с изломами. */
  onResetBends?(id: string): void;
}

const panelClass = 'flex min-w-75 flex-1 flex-col gap-3.5 border-l border-border bg-panel p-3';

/**
 * Модель обрезает пробелы по краям при каждой правке, поэтому поле, целиком управляемое значением
 * из схемы, не дало бы набрать пробел. Пока поле в фокусе, показывается набранный текст.
 */
function useDraft(value: string) {
  const [draft, setDraft] = useState<string | null>(null);
  return {
    value: draft ?? value,
    onChange: setDraft,
    onBlur: () => setDraft(null),
  };
}

function TextField({
  label,
  value,
  onCommit,
  testId,
  allowEmpty = true,
}: {
  label: string;
  value: string;
  onCommit(value: string): void;
  testId?: string;
  /** false: пустую строку не отправлять (название узла обязательно). */
  allowEmpty?: boolean;
}) {
  const draft = useDraft(value);
  return (
    <Input
      label={label}
      data-testid={testId}
      value={draft.value}
      onBlur={draft.onBlur}
      onChange={(e) => {
        draft.onChange(e.target.value);
        if (allowEmpty || e.target.value.trim() !== '') onCommit(e.target.value);
      }}
    />
  );
}

function AreaField({
  label,
  value,
  onCommit,
  testId,
}: {
  label: string;
  value: string;
  onCommit(value: string): void;
  testId: string;
}) {
  const draft = useDraft(value);
  return (
    <Textarea
      label={label}
      data-testid={testId}
      value={draft.value}
      onBlur={draft.onBlur}
      onChange={(e) => {
        draft.onChange(e.target.value);
        onCommit(e.target.value);
      }}
    />
  );
}

function typeOptions(
  defs: readonly { key: string; label: string }[],
  current: string,
): SelectOption[] {
  const options = defs.map((d) => ({ value: d.key, label: d.label }));
  // Незнакомый тип остаётся в списке, чтобы выбор показывал его, а не пустое место.
  if (!defs.some((d) => d.key === current)) options.push({ value: current, label: current });
  return options;
}

function readProp(props: SchemaNode['props'], key: string): string {
  const value = props?.[key];
  return typeof value === 'string' ? value : '';
}

function TypeFields({
  fields,
  props,
  onChange,
}: {
  fields: readonly { key: string; labelKey: string }[];
  props: SchemaNode['props'];
  onChange(props: Record<string, unknown>): void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {fields.map((field) => (
        <TextField
          key={field.key}
          label={t(field.labelKey, field.key)}
          testId={`inspector-field-${field.key}`}
          value={readProp(props, field.key)}
          onCommit={(value) => onChange({ ...props, [field.key]: value })}
        />
      ))}
    </>
  );
}

function OtherProperties({ items }: { items: readonly OtherProperty[] }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <section
      aria-labelledby="inspector-other-title"
      data-testid="inspector-other"
      className="flex flex-col gap-1 border-t border-border pt-3"
    >
      <h3 id="inspector-other-title" className="text-caption font-semibold text-muted">
        {t('editor.inspector.otherProps')}
      </h3>
      <span className="text-caption text-faint">{t('editor.inspector.otherPropsReadOnly')}</span>
      {/* tabIndex: a scrolling region must be reachable by keyboard */}
      <dl
        tabIndex={0}
        className="m-0 flex max-h-56 flex-col gap-1.5 overflow-auto rounded-md focus-visible:outline-2 focus-visible:outline-accent"
      >
        {items.map((item) => (
          <div key={`${item.origin}:${item.key}`} className="flex min-w-0 flex-col">
            <dt className="font-mono text-mono break-words text-muted">{item.key}</dt>
            <dd className="m-0 font-mono text-mono break-words whitespace-pre-wrap text-text">
              {item.text}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Footer({
  id,
  deleteLabel,
  onDelete,
}: {
  id: string;
  deleteLabel: string;
  onDelete(): void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex-1" />
      <div className="flex items-center justify-between border-t border-border pt-3">
        <span data-testid="inspector-id" className="font-mono text-mono text-faint">
          {t('editor.inspector.id')}: {id}
        </span>
        <Button variant="danger" data-testid="inspector-delete" onClick={onDelete}>
          {deleteLabel}
        </Button>
      </div>
    </>
  );
}

function NodeIcon({ typeKey }: { typeKey: string }) {
  const { icon, colorToken } = getNodeType(typeKey);
  return (
    <span
      className="grid size-control-md shrink-0 place-items-center rounded-md"
      style={{
        color: `var(--color-${colorToken})`,
        backgroundColor: `color-mix(in srgb, var(--color-${colorToken}) 15%, transparent)`,
      }}
    >
      <Icon name={icon} />
    </span>
  );
}

function Header({
  icon,
  title,
  caption,
}: {
  icon: React.ReactNode;
  title: string;
  caption: string;
}) {
  return (
    <div className="flex items-center gap-2.5">
      {icon}
      <div className="flex min-w-0 flex-col">
        <h2 className="truncate text-title text-text">{title}</h2>
        <span className="text-caption text-faint">{caption}</span>
      </div>
    </div>
  );
}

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

function NodePanel({
  schema,
  node,
  onUpdateNode,
  onDelete,
  onSelect,
}: Pick<InspectorProps, 'schema' | 'onUpdateNode' | 'onDelete' | 'onSelect'> & {
  node: SchemaNode;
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

function EndButton({
  label,
  testId,
  schema,
  nodeId,
  onSelect,
}: {
  label: string;
  testId: string;
  schema: InspectorSchema;
  nodeId: string;
  onSelect(selection: EditorSelection): void;
}) {
  const node = schema.nodes.find((n) => n.id === nodeId);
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

function EdgePanel({
  schema,
  edge,
  onUpdateEdge,
  onDelete,
  onSelect,
  onResetBends,
}: Pick<InspectorProps, 'schema' | 'onUpdateEdge' | 'onDelete' | 'onSelect' | 'onResetBends'> & {
  edge: SchemaEdge;
}) {
  const { t } = useTranslation();
  const def = getEdgeType(edge.type);
  return (
    <>
      <Header
        icon={
          <span className="grid size-control-md shrink-0 place-items-center rounded-md bg-field text-muted">
            <Icon name="export" className="-rotate-90" />
          </span>
        }
        title={edge.name ?? t('editor.inspector.edgeUnnamed')}
        caption={t('editor.inspector.selectedEdge')}
      />
      <Select
        label={t('editor.inspector.type')}
        data-testid="inspector-type"
        value={edge.type}
        options={typeOptions(EDGE_TYPES, edge.type)}
        onValueChange={(type) => onUpdateEdge(edge.id, { type })}
      />
      <TextField
        label={t('editor.inspector.name')}
        testId="inspector-name"
        value={edge.name ?? ''}
        onCommit={(name) => onUpdateEdge(edge.id, { name })}
      />
      <AreaField
        label={t('editor.inspector.description')}
        testId="inspector-description"
        value={edge.description ?? ''}
        onCommit={(description) => onUpdateEdge(edge.id, { description })}
      />
      <TypeFields
        fields={def.fields}
        props={edge.props}
        onChange={(props) => onUpdateEdge(edge.id, { props })}
      />
      <OtherProperties
        items={otherEdgeProperties(
          edge,
          def.fields.map((f) => f.key),
        )}
      />
      <EndButton
        label={t('editor.inspector.from')}
        testId="inspector-from"
        schema={schema}
        nodeId={edge.from.node}
        onSelect={onSelect}
      />
      <EndButton
        label={t('editor.inspector.to')}
        testId="inspector-to"
        schema={schema}
        nodeId={edge.to.node}
        onSelect={onSelect}
      />
      {schema.bends === true && onResetBends ? (
        <Button data-testid="inspector-reset-bends" onClick={() => onResetBends(edge.id)}>
          {t('editor.inspector.resetBends')}
        </Button>
      ) : null}
      <Footer
        id={edge.id}
        deleteLabel={t('editor.inspector.deleteEdge')}
        onDelete={() => onDelete({ nodes: [], edges: [edge.id] })}
      />
    </>
  );
}

export function Inspector({
  schema,
  selection,
  onUpdateNode,
  onUpdateEdge,
  onDelete,
  onSelect,
  onResetBends,
}: InspectorProps) {
  const { t } = useTranslation();
  const count = selection.nodes.length + selection.edges.length;
  const node = count === 1 ? schema.nodes.find((n) => n.id === selection.nodes[0]) : undefined;
  const edge = count === 1 ? schema.edges.find((e) => e.id === selection.edges[0]) : undefined;

  if (node) {
    return (
      <aside className={panelClass} data-testid="inspector" data-mode="node">
        {/* key: черновик поля не переходит на другой узел */}
        <NodePanel
          key={node.id}
          schema={schema}
          node={node}
          onUpdateNode={onUpdateNode}
          onDelete={onDelete}
          onSelect={onSelect}
        />
      </aside>
    );
  }
  if (edge) {
    return (
      <aside className={panelClass} data-testid="inspector" data-mode="edge">
        <EdgePanel
          key={edge.id}
          schema={schema}
          edge={edge}
          onUpdateEdge={onUpdateEdge}
          onDelete={onDelete}
          onSelect={onSelect}
          onResetBends={onResetBends}
        />
      </aside>
    );
  }
  if (count > 1) {
    return (
      <aside className={panelClass} data-testid="inspector" data-mode="multiple">
        <p data-testid="inspector-count" className="text-title text-text">
          {t('editor.inspector.selectedCount', { count })}
        </p>
        <div className="flex-1" />
        <div className="flex justify-end border-t border-border pt-3">
          <Button
            variant="danger"
            data-testid="inspector-delete"
            onClick={() => onDelete(selection)}
          >
            {t('editor.inspector.deleteSelected')}
          </Button>
        </div>
      </aside>
    );
  }
  return (
    <aside className={panelClass} data-testid="inspector" data-mode="empty">
      <h2 className="text-title text-text">{t('editor.inspector.nothingSelected')}</h2>
      <p className="text-caption text-faint">{t('editor.inspector.selectHint')}</p>
    </aside>
  );
}
