import type { LeftoverWork } from './unsaved-work-registry';

export interface LeftoverDialogProps {
  leftover: LeftoverWork | null;
  onClose: () => void;
}
