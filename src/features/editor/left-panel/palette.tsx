import type { DragEvent, KeyboardEvent } from 'react';
import { NODE_TYPE_MIME } from '../../../canvas';
import { useTranslation } from '../../../i18n';
import { NODE_TYPES } from '../../../model/registry';
import { Icon } from '../../../ui/components/icon';

export interface PaletteProps {
  /** Enter на пункте: добавить узел этого типа в центр листа. */
  onAdd(type: string): void;
}

/** Подложка значка: цвет типа с альфой 15 % (0x26), как на макете. */
const tileStyle = (colorToken: string) => ({
  color: `var(--color-${colorToken})`,
  backgroundColor: `color-mix(in srgb, var(--color-${colorToken}) 15%, transparent)`,
});

export function Palette({ onAdd }: PaletteProps) {
  const { t } = useTranslation();

  const onDragStart = (event: DragEvent<HTMLButtonElement>, type: string) => {
    event.dataTransfer.setData(NODE_TYPE_MIME, type);
    event.dataTransfer.effectAllowed = 'copy';
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, type: string) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    onAdd(type);
  };

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-caption font-semibold text-muted">{t('editor.left.nodes')}</h2>
      <p className="text-caption text-faint">{t('editor.left.dragHint')}</p>
      <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-1.5">
        {NODE_TYPES.map((def) => (
          <button
            key={def.key}
            type="button"
            draggable
            data-testid="palette-item"
            data-node-type={def.key}
            onDragStart={(event) => onDragStart(event, def.key)}
            onKeyDown={(event) => onKeyDown(event, def.key)}
            className="flex h-9.5 cursor-grab items-center gap-2 rounded-md border border-border bg-field px-1.5 text-left text-body text-text outline-accent outline-offset-1 hover:border-edge focus-visible:outline-2 active:cursor-grabbing"
          >
            <span
              className="grid size-control-xs shrink-0 place-items-center rounded-sm"
              style={tileStyle(def.colorToken)}
            >
              <Icon name={def.icon} />
            </span>
            <span className="truncate">{def.label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
