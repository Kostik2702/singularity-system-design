import type { ReactNode } from 'react';

export interface ScreenBoundaryProps {
  children: ReactNode;
  /** Leads to the project list. */
  onBack(): void;
}
