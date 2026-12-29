import * as RadixSelect from '@radix-ui/react-select';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { Icon } from '../icon';
import { cx, labelledRowClass } from '../styles';

export type SelectOption = { value: string; label: ReactNode; disabled?: boolean };

export type SelectProps = Omit<
  ComponentProps<'button'>,
  'value' | 'defaultValue' | 'children' | 'dir' | 'onChange'
> & {
  /** Подпись поля: рендерится настоящим <label for>, связанным с кнопкой-триггером. */
  label: ReactNode;
  /** Подпись остаётся в DOM как доступное имя, но скрыта с экрана (sr-only): для ячейки таблицы. */
  hideLabel?: boolean;
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: ReactNode;
  /** Только для галереи: открывает список сразу. */
  defaultOpen?: boolean;
  /** Подпись над списком (top, по умолчанию) или слева в колонке 160px (start). */
  labelPlacement?: 'top' | 'start';
  /** Ширина кнопки и списка: на всю ширину (fill, по умолчанию) или 220px (fixed). */
  triggerWidth?: 'fill' | 'fixed';
};

/**
 * Остальные атрибуты (id, disabled, aria-*, data-*, ref, className) попадают на кнопку-триггер.
 * data-preview-hover / data-preview-focus показывают состояния в галерее без мыши.
 */
export function Select({
  label,
  hideLabel = false,
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  defaultOpen,
  labelPlacement = 'top',
  triggerWidth = 'fill',
  disabled,
  name,
  id,
  className,
  ...rest
}: SelectProps) {
  const autoId = useId();
  const triggerId = id ?? autoId;

  return (
    <div
      className={
        labelPlacement === 'start' && !hideLabel
          ? cx(labelledRowClass, 'items-center')
          : 'flex flex-col gap-1'
      }
    >
      <label htmlFor={triggerId} className={hideLabel ? 'sr-only' : 'text-caption text-muted'}>
        {label}
      </label>
      <RadixSelect.Root
        value={value}
        defaultValue={defaultValue}
        onValueChange={onValueChange}
        defaultOpen={defaultOpen}
        disabled={disabled}
        name={name}
      >
        <RadixSelect.Trigger
          {...rest}
          id={triggerId}
          className={cx(
            `inline-flex h-control-md ${triggerWidth === 'fixed' ? 'w-55 max-w-full' : ''} cursor-pointer items-center justify-between gap-2 rounded-md border border-control bg-field px-2 text-body text-text outline-accent outline-offset-1 data-placeholder:text-faint enabled:hover:border-edge focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50 data-preview-hover:border-edge data-preview-focus:outline-2`,
            className,
          )}
        >
          <RadixSelect.Value placeholder={placeholder} />
          <RadixSelect.Icon>
            <Icon name="chevron-down" />
          </RadixSelect.Icon>
        </RadixSelect.Trigger>
        <RadixSelect.Portal>
          <RadixSelect.Content
            position="popper"
            sideOffset={4}
            style={{ minWidth: 'var(--radix-select-trigger-width)' }}
            className="z-50 overflow-hidden rounded-md border border-border bg-panel text-text"
          >
            <RadixSelect.Viewport className="p-1">
              {options.map((option) => (
                <RadixSelect.Item
                  key={option.value}
                  value={option.value}
                  disabled={option.disabled}
                  // high contrast: the fill shows where the keys are; without `forced-color-adjust: none` the text
                  // gets a window-coloured backplate, and the check mark stays in the colour of the theme
                  className="group flex h-control-sm cursor-pointer items-center gap-2 rounded-sm px-2 text-body outline-none data-disabled:cursor-not-allowed data-disabled:opacity-50 data-highlighted:bg-field forced-colors:data-highlighted:forced-color-adjust-none forced-colors:data-highlighted:bg-[Highlight] forced-colors:data-highlighted:text-[HighlightText]"
                >
                  <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                  <RadixSelect.ItemIndicator className="ml-auto text-accent forced-colors:group-data-highlighted:text-[HighlightText]">
                    <Icon name="check" />
                  </RadixSelect.ItemIndicator>
                </RadixSelect.Item>
              ))}
            </RadixSelect.Viewport>
          </RadixSelect.Content>
        </RadixSelect.Portal>
      </RadixSelect.Root>
    </div>
  );
}
