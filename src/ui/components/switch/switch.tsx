import * as RadixSwitch from '@radix-ui/react-switch';
import type { ComponentProps } from 'react';
import { focusRing } from '../button/button';

export type SwitchProps = Omit<ComponentProps<typeof RadixSwitch.Root>, 'asChild' | 'children'>;

/**
 * Подписи нет: имя даёт aria-label / aria-labelledby или внешний <label for>.
 * Остальные атрибуты (id, disabled, data-*, ref, className) попадают на кнопку role=switch.
 */
export function Switch({ className, ...rest }: SwitchProps) {
  return (
    <RadixSwitch.Root
      {...rest}
      className={`inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full bg-border enabled:hover:bg-edge data-[state=checked]:bg-accent data-[state=checked]:enabled:hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50 data-preview-hover:bg-edge data-[state=checked]:data-preview-hover:bg-accent-hover ${focusRing}${className ? ` ${className}` : ''}`}
    >
      <RadixSwitch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-muted transition-transform data-[state=checked]:translate-x-4.5 data-[state=checked]:bg-on-accent" />
    </RadixSwitch.Root>
  );
}
