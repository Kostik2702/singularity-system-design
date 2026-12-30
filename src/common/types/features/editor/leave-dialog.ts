import type { LeaveQuestion, LeaveAnswer } from './project-session';

export interface LeaveDialogProps {
  /** `null`: the dialog is closed. */
  question: LeaveQuestion | null;
  onAnswer(answer: LeaveAnswer): void;
}
