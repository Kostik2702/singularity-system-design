/**
 * Состояния hover и focus-visible дублируются атрибутами data-preview-hover / data-preview-focus:
 * галерея ставит их без мыши и клавиатуры.
 */
export const focusRing =
  'outline-accent outline-offset-1 focus-visible:outline-2 data-preview-focus:outline-2';

/** Общие классы текстового поля (Input, Textarea); высота и отступы задаёт сам компонент. */
export const fieldClass =
  'rounded-md border border-control bg-field px-2 text-body text-text outline-accent outline-offset-1 placeholder:text-faint enabled:hover:border-edge focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50 data-preview-hover:border-edge data-preview-focus:outline-2';

/** Сетка «подпись 160px + поле»; выравнивание по вертикали (items-*) добавляет вызывающий. */
export const labelledRowClass = 'grid grid-cols-[--spacing(40)_minmax(0,1fr)] gap-x-4';

/** Склейка классов: пустые и ложные значения пропускаются. */
export function cx(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}
