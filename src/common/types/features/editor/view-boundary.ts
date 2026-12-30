import type { ReactNode } from 'react';

export interface ViewBoundaryProps {
  /** Called once; the owner switches the view away, which unmounts the boundary. */
  onError(error: unknown): void;
  children: ReactNode;
}

export interface ViewBoundaryState {
  hasFailed: boolean;
}
