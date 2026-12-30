import type { ReactNode } from 'react';

export interface GalleryExample {
  name: string;
  render: () => ReactNode;
  /** The example covers the page (a modal of Radix), so the page shows it on a button press. */
  isOverlay?: boolean;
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
