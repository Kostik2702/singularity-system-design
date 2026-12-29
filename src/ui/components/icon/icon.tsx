import type { ComponentProps } from 'react';
import { cx } from '../styles';

/** Сетка 16x16, линия 1.5, round-концы; каждый значок - список контуров. */
const paths = {
  client: [
    'M3 3h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
    'M6 14h4',
    'M8 11v3',
  ],
  service: ['M8 1.5l5.5 3.2v6.6L8 14.5l-5.5-3.2V4.7z', 'M2.5 4.7L8 8l5.5-3.3', 'M8 8v6.5'],
  database: [
    'M3 4c0-1.1 2.2-2 5-2s5 .9 5 2-2.2 2-5 2-5-.9-5-2z',
    'M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4',
    'M3 8c0 1.1 2.2 2 5 2s5-.9 5-2',
  ],
  cache: ['M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z'],
  queue: ['M2 5h3v6H2z', 'M6.5 5h3v6h-3z', 'M11 5h3v6h-3z'],
  gateway: ['M3 14V7a5 5 0 0 1 10 0v7', 'M1.5 14h13', 'M8 14V9'],
  external: [
    'M12 9v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h4',
    'M10 2h4v4',
    'M14 2L7.5 8.5',
  ],
  note: ['M3 2h10v8l-4 4H3z', 'M13 10H9v4', 'M5.5 5.5h5', 'M5.5 8h3'],
  folder: ['M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z'],
  sheet: ['M4 2h5l3 3v9H4z', 'M9 2v3h3', 'M6.5 8.5h3', 'M6.5 11h3'],
  'chevron-down': ['M4 6l4 4 4-4'],
  'arrow-left': ['M13 8H3', 'M7 4L3 8l4 4'],
  undo: ['M5.5 3l-3 3 3 3', 'M2.5 6H9a4 4 0 0 1 0 8H6'],
  redo: ['M10.5 3l3 3-3 3', 'M13.5 6H7a4 4 0 0 0 0 8h3'],
  save: [
    'M3 2h8l3 3v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z',
    'M5 2v4h5V2',
    'M5 14v-4h6v4',
  ],
  export: ['M8 10V2', 'M5 5l3-3 3 3', 'M3 9v4a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V9'],
  plus: ['M8 3v10', 'M3 8h10'],
  minus: ['M3 8h10'],
  settings: [
    'M2 4h4.25',
    'M9.75 4H14',
    'M8 2.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5z',
    'M2 12h2.25',
    'M7.75 12H14',
    'M6 10.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5z',
  ],
  check: ['M3 8.5l3.5 3.5L13 4.5'],
  close: ['M4 4l8 8', 'M12 4l-8 8'],
  edit: ['M10.5 2.5l3 3L5 14H2v-3z', 'M9 4l3 3'],
  trash: [
    'M2.5 4h11',
    'M6 4V2.5h4V4',
    'M3.5 4l.7 8.9a1 1 0 0 0 1 .9h5.6a1 1 0 0 0 1-.9l.7-8.9',
    'M6.5 7v4',
    'M9.5 7v4',
  ],
  'chevron-right': ['M6 4l4 4-4 4'],
  'chevron-left': ['M10 4L6 8l4 4'],
  copy: [
    'M5.5 5.5h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z',
    'M2.5 10.5v-7a1 1 0 0 1 1-1h7',
  ],
  warning: ['M8 2l6.5 11.5h-13z', 'M8 6.5v3', 'M8 11.6v.1'],
  info: ['M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z', 'M8 7.25v4', 'M8 4.9v.1'],
  contracts: ['M2.5 4.5h7', 'M2.5 8h11', 'M2.5 11.5h7', 'M11.5 2.5l2 2-2 2', 'M6.5 9.5l-2 2 2 2'],
  incomplete: ['M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5z'],
} as const;

export type IconName = keyof typeof paths;

/** Имена всех значков в порядке тикета SSD-7. */
export const iconNames = Object.keys(paths) as IconName[];

export type IconProps = Omit<ComponentProps<'svg'>, 'name' | 'children'> & {
  name: IconName;
  /** xs = 12, sm = 16, md = 20. */
  size?: 'xs' | 'sm' | 'md';
};

const sizeClass = { xs: 'size-3', sm: 'size-4', md: 'size-5' } as const;

/** Декоративный по умолчанию (aria-hidden); с aria-label становится role="img". */
export function Icon({ name, size = 'sm', className, ...rest }: IconProps) {
  const labelled = rest['aria-label'] !== undefined;

  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={labelled ? undefined : true}
      role={labelled ? 'img' : undefined}
      data-icon={name}
      {...rest}
      className={cx(sizeClass[size], 'shrink-0', className)}
    >
      {paths[name].map((d) => (
        <path key={d} d={d} strokeDasharray={name === 'incomplete' ? '2.2 2.2' : undefined} />
      ))}
    </svg>
  );
}
