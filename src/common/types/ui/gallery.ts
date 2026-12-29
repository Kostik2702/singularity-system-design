import type { ReactNode } from 'react';

export interface GalleryExample {
  name: string;
  render: () => ReactNode;
  /** Пример перекрывает страницу (модальный Radix): страница показывает его по кнопке. */
  overlay?: boolean;
}

export interface GalleryDefinition {
  title: string;
  examples: GalleryExample[];
}
