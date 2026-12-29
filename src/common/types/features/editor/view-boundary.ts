import type { ReactNode } from 'react';

export interface ViewBoundaryProps {
  /** Called once with the error; the owner switches the view away, which unmounts the boundary. */
  onError(error: unknown): void;
  children: ReactNode;
}
