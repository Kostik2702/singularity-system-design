import type { ComponentProps } from 'react';
import type { paths } from '@/ui/components/icon/icon';

export type IconName = keyof typeof paths;

export interface IconProps extends Omit<ComponentProps<'svg'>, 'name' | 'children'> {
  name: IconName;
  /** `xs` is 12px, `sm` 16px, `md` 20px. */
  size?: 'xs' | 'sm' | 'md';
}
