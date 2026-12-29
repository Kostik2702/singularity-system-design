import { createContext, useContext } from 'react';
import type { InspectorSchema } from '../../../common/types/features/editor/inspector-view';
import type { OtherProperty } from '../../../common/types/features/editor/other-properties';
import type { EditorSelection } from '../../../common/types/editor/editor-selection';
import { useTranslation } from '../../../i18n';
import { getNodeType } from '../../../model/registry';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { ListItem } from '../../../ui/components/list-item';
import { TypeTile } from '../../../ui/components/type-tile';

/** The id of the node or edge the panel shows: it is not printed, the heading keeps it in `title`. */
export const PanelIdContext = createContext<string | undefined>(undefined);

export function OtherProperties({ items }: { items: readonly OtherProperty[] }) {
  const { t } = useTranslation();

  if (items.length === 0) {
    return null;
  }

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

export function Footer({
  id,
  deleteLabel,
  onDelete,
}: {
  id: string;
  deleteLabel: string;
  onDelete(): void;
}) {
  return (
    <>
      <div className="flex-1" />
      <div
        data-entity-id={id}
        className="flex items-center justify-end border-t border-border pt-3"
      >
        <Button variant="danger" data-testid="inspector-delete" onClick={onDelete}>
          {deleteLabel}
        </Button>
      </div>
    </>
  );
}

export function NodeIcon({ typeKey }: { typeKey: string }) {
  const { icon, colorToken } = getNodeType(typeKey);

  return <TypeTile colorToken={colorToken} icon={icon} size="md" />;
}

export function Header({
  icon,
  title,
  caption,
}: {
  icon: React.ReactNode;
  title: string;
  caption: string;
}) {
  const id = useContext(PanelIdContext);

  return (
    <div className="flex items-center gap-2.5">
      {icon}
      <div className="flex min-w-0 flex-col">
        <h2 data-testid="inspector-title" title={id} className="truncate text-title text-text">
          {title}
        </h2>
        <span className="text-caption text-faint">{caption}</span>
      </div>
    </div>
  );
}

export function EndButton({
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
