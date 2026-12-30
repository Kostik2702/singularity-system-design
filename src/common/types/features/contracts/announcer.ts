import type { EdgeContractRef } from '@/common/types/model/contracts/contract';

export interface AnnouncementAction {
  label: string;
  /**
   * `false`: nothing was undone, as the history is held, the screen is busy or the step is not the
   * last.
   */
  run: () => boolean;
  /**
   * `false` once the named step is no longer the last in the history: the announcement is removed.
   */
  isStillValid?: () => boolean;
  /** The deleted contract the action brings back: the focus of the vanishing button moves there. */
  restores?: EdgeContractRef;
}

export interface Announcement {
  id: number;
  text: string;
  action?: AnnouncementAction;
  /** For the screen reader only, not drawn on screen. */
  isQuiet?: boolean;
}

export type AnnouncementContent = Omit<Announcement, 'id'>;

export interface Announcer {
  announcement: Announcement | null;
  announce: (text: string, action?: AnnouncementAction) => void;
  announceQuietly: (text: string) => void;
  dismiss: () => void;
  /**
   * `last` is the announcement number of this render, `spoken()` the one at the moment of the call.
   */
  last: number;
  spoken: () => number;
}

export type HistoryStepNotice = Pick<Announcement, 'id' | 'text'>;
