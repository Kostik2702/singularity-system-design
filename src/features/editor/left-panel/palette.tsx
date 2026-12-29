import type { DragEvent, KeyboardEvent } from 'react';
import { NODE_TYPE_MIME } from '../../../canvas';
import type { PaletteProps } from '../../../common/types/features/editor/palette';
import { KEYBOARD_KEY } from '../../../common/constants/shared/keyboard-key';
import { useTranslation } from '../../../i18n';
import { NODE_TYPES } from '../../../model/registry';
import { TypeTile } from '../../../ui/components/type-tile';

export function Palette({ onAdd }: PaletteProps) {
  const { t } = useTranslation();

  const onDragStart = (event: DragEvent<HTMLButtonElement>, type: string) => {
    event.dataTransfer.setData(NODE_TYPE_MIME, type);
    event.dataTransfer.effectAllowed = 'copy';
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, type: string) => {
    if (event.key !== KEYBOARD_KEY.enter) {
      return;
    }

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
            onClick={() => onAdd(def.key)}
            className="flex h-9.5 cursor-grab items-center gap-2 rounded-md border border-border bg-field px-1.5 text-left text-body text-text outline-accent outline-offset-1 hover:border-edge focus-visible:outline-2 active:cursor-grabbing"
          >
            <TypeTile colorToken={def.colorToken} icon={def.icon} size="xs" />
            <span className="truncate">{def.label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
