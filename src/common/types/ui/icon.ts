import type { ComponentProps } from 'react';
import type { paths } from '../../../ui/components/icon/icon';

export type IconName = keyof typeof paths;

export interface IconProps extends Omit<ComponentProps<'svg'>, 'name' | 'children'> {
  name: IconName;
  /** xs = 12, sm = 16, md = 20. */
  size?: 'xs' | 'sm' | 'md';
}
