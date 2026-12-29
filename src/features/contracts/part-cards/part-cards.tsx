import type { PartCardsProps } from '@/common/types/features/contracts/edit-fields';
import { partStep } from '@/model/contracts';
import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { useEditCommands, useEditGet, useEditSelect } from '@/features/contracts/edit-context';
import { partsAt } from '@/features/contracts/edit-support';
import { noEnterRepeat } from '@/features/contracts/field-shared';
import { MoveButtons } from './move-buttons';
import { moveRow, partRows, removeRow } from './part-rows';

/** Повторяемые части (ответы, ошибки, ответные сообщения): карточки с рамкой, порядок, удаление, «Добавить» (ux.md §2.3, п. 5). */
export function PartCards({ path, titleKey, deleteKey, addKey, make, children }: PartCardsProps) {
  // карточки зависят только от состава списка: набор в поле части карточки не трогает
  const cards = useEditSelect((data) =>
    partRows(data.raw, path).map(({ at, key }) => ({ at, key })),
  );
  const current = useEditGet();
  const commands = useEditCommands();
  const { t } = commands;

  return (
    <div data-parts={path.join('.')} className="flex flex-col gap-2">
      {cards.map(({ at, key: cardKey }, i) => (
        <div
          key={cardKey}
          role="group"
          aria-label={t(titleKey, { n: i + 1 })}
          className="flex flex-col gap-2 rounded-md border border-border p-2.5"
        >
          <div className="flex items-center gap-1">
            <span className="flex-1 text-caption font-semibold text-muted">
              {t(titleKey, { n: i + 1 })}
            </span>
            <MoveButtons
              index={i}
              total={cards.length}
              t={t}
              onMove={(to) => moveRow(commands, { path, at }, to)}
            />
            <IconButton
              icon="trash"
              size={24}
              aria-label={`${t(deleteKey)}: ${t(titleKey, { n: i + 1 })}`}
              onKeyDown={noEnterRepeat}
              onClick={(event) => removeRow(commands, { path, at, place: i }, event.currentTarget)}
            />
          </div>
          {children((key) => [...path, partStep(at), key])}
        </div>
      ))}
      <div>
        <Button
          size="xs"
          variant="quiet"
          data-add
          onKeyDown={noEnterRepeat}
          onClick={() => commands.addPart(path, make(partsAt(current().raw, path)))}
        >
          <Icon name="plus" size="xs" />
          {t(addKey)}
        </Button>
      </div>
    </div>
  );
}
