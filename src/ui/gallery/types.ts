import type { ReactNode } from 'react';

export type GalleryExample = {
  name: string;
  render: () => ReactNode;
  /** Пример перекрывает страницу (модальный Radix): страница показывает его по кнопке. */
  overlay?: boolean;
};

export type GalleryDefinition = {
  title: string;
  examples: GalleryExample[];
};
