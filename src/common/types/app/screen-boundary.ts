import type { ReactNode } from 'react';

export interface ScreenBoundaryProps {
  children: ReactNode;
  /** Leads to the project list. */
  onBack(): void;
}

export interface ErrorPanelProps {
  onRetry(): void;
  onBack?: () => void;
}

export interface ScreenBoundaryState {
  hasFailed: boolean;
}
