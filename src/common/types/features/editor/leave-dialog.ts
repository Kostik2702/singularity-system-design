import type { LeaveQuestion, LeaveAnswer } from './project-session';

export interface LeaveDialogProps {
  /** Null: no question, the dialog is closed. */
  question: LeaveQuestion | null;
  onAnswer(answer: LeaveAnswer): void;
}
