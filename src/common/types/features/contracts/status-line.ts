import type { Announcement, AnnouncementAction } from './announcer';

export interface StatusLineProps {
  announcement: Announcement;
  onRun: (action: AnnouncementAction) => void;
  onFocusLost: (action: AnnouncementAction) => void;
}

export interface ActionButtonProps extends Pick<StatusLineProps, 'onRun' | 'onFocusLost'> {
  action: AnnouncementAction;
}
