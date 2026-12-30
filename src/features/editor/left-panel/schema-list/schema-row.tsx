import type { SchemaRowProps } from '@/common/types/features/editor/left-panel/schema-row';
import { useTranslation } from '@/i18n';
import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { ListItem } from '@/ui/components/list-item';
import { joinClassNames } from '@/ui/components/styles';

export const ACTION_SIZE_PX = 24;

const actionsClass = 'absolute top-1 right-1 flex gap-1';
// The row of actions shows on hover and focus, and stays shown on the active row
const actionsHidden = 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100';

// High contrast: the buttons lie on the Highlight of the open row, and their own colours would be
// lost on it.
const actionOnFill =
  'forced-colors:forced-color-adjust-none forced-colors:bg-transparent! forced-colors:text-[HighlightText]! forced-colors:border-[HighlightText]! forced-colors:outline-[HighlightText]';

export function SchemaRow(props: SchemaRowProps) {
  const { schema, isActive, isHidden, onSelect, onRename, onDelete, onGone } = props;
  const { t } = useTranslation();

  // The cleanup runs before the node is removed: the focus is still in it
  function watchRemoval(element: HTMLDivElement | null) {
    return () => {
      if (element?.contains(document.activeElement)) {
        onGone(element);
      }
    };
  }

  return (
    <div
      data-testid="schema-item"
      data-schema-id={schema.id}
      data-active={isActive ? 'true' : 'false'}
      className={joinClassNames('group relative', isHidden && 'hidden')}
      ref={watchRemoval}
    >
      <ListItem
        selected={isActive}
        onClick={() => onSelect(schema.id)}
        className={isActive ? 'pr-14' : 'group-focus-within:pr-14 group-hover:pr-14'}
      >
        <Icon
          name="sheet"
          className={isActive ? 'text-accent forced-colors:text-[HighlightText]' : undefined}
        />
        <span className="truncate" title={schema.name}>
          {schema.name}
        </span>
      </ListItem>
      <div className={joinClassNames(actionsClass, isActive ? 'opacity-100' : actionsHidden)}>
        <IconButton
          icon="edit"
          size={ACTION_SIZE_PX}
          className={isActive ? actionOnFill : undefined}
          aria-label={t('editor.left.rename')}
          onClick={onRename}
        />
        <IconButton
          icon="trash"
          size={ACTION_SIZE_PX}
          className={isActive ? actionOnFill : undefined}
          aria-label={t('editor.left.deleteDiagram')}
          onClick={onDelete}
        />
      </div>
    </div>
  );
}
