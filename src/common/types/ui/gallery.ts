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

/** A `*.gallery.tsx` file as the gallery loads it. */
export interface GalleryModule {
  default: GalleryDefinition;
}

export interface GalleryExampleBodyProps {
  example: GalleryExample;
  label: string;
}
