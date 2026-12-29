import type { PartCardsProps } from '../../common/types/features/contracts/edit-fields';
import type { MoveButtonsProps } from '../../common/types/features/contracts/edit-fields';
import type { ContractEditCommandsContext } from '../../common/types/features/contracts/edit-context';
import type {
  ContractPath,
  ContractPartAddress,
} from '../../common/types/model/contracts/contract-path';
import { partAddresses, partKeys, partStep } from '../../model/contracts';
import { Button } from '../../ui/components/button';
import { Icon } from '../../ui/components/icon';
import { IconButton } from '../../ui/components/icon-button';
import { settleDrafts } from './draft-input';
import { useEditCommands, useEditGet, useEditSelect } from './edit-context';
import { partsAt } from './edit-support';
import { noEnterRepeat } from './field-shared';
import { removeAndFocus } from './focus';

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
              onMove={(to) => moveRow(commands, path, at, to)}
            />
            <IconButton
              icon="trash"
              size={24}
              aria-label={`${t(deleteKey)}: ${t(titleKey, { n: i + 1 })}`}
              onKeyDown={noEnterRepeat}
              onClick={(event) => removeRow(commands, path, at, i, event.currentTarget)}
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

/**
 * Части списка по пути с адресом (`at`, part-step.ts) и ключом строки; повторы id считаются одним проходом по списку.
 * Контракт формы читается по своей схеме, так что `partsAt` ничего не выбрасывает и место в нём равно месту в списке.
 */
export function partRows(root: unknown, path: ContractPath) {
  const parts = partsAt(root, path);
  const ids = parts.map((part) => part['id'] as string);
  const addresses = partAddresses(ids);
  const keys = partKeys(ids);

  return parts.map((part, i) => ({ part, at: addresses[i]!, key: keys[i]! }));
}

export function removeRow(
  commands: ContractEditCommandsContext,
  path: ContractPath,
  at: ContractPartAddress,
  place: number,
  button: Element,
): void {
  settleDrafts();
  removeAndFocus(button, place, () => commands.removePart(path, at));
}

export function moveRow(
  commands: ContractEditCommandsContext,
  path: ContractPath,
  at: ContractPartAddress,
  to: number,
): void {
  settleDrafts();
  commands.movePart(path, at, to);
}

/**
 * Кнопки порядка части: вверх, вниз (FR-40, Should). На краю не `disabled`, а `aria-disabled`: часть, дошедшая до
 * края, оставляет фокус на своей кнопке (SSD-808, G-5).
 */
export function MoveButtons({ index, total, t, onMove }: MoveButtonsProps) {
  return (
    <>
      <IconButton
        icon="chevron-down"
        size={24}
        aria-label={t('moveUp')}
        className="rotate-180"
        aria-disabled={index <= 0 || undefined}
        onClick={() => {
          if (index > 0) {
            onMove(index - 1);
          }
        }}
      />
      <IconButton
        icon="chevron-down"
        size={24}
        aria-label={t('moveDown')}
        aria-disabled={index >= total - 1 || undefined}
        onClick={() => {
          if (index < total - 1) {
            onMove(index + 1);
          }
        }}
      />
    </>
  );
}
