import { useTranslation } from '../../../i18n';
import type { EditorSelection } from '../../../editor';
import { getNodeType } from '../../../model/registry';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { ListItem } from '../../../ui/components/list-item';
import type { InspectorSchema } from './inspector-view';
import type { OtherProperty } from './other-properties';

export function OtherProperties({ items }: { items: readonly OtherProperty[] }) {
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

export function Footer({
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

export function NodeIcon({ typeKey }: { typeKey: string }) {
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

export function Header({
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
