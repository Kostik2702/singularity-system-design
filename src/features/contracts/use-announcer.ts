import { useCallback, useEffect, useState } from 'react';

/** Срок объявления с действием: как у «Контракт удалён» (ux.md §2.5, решение SSD-532). */
export const ANNOUNCE_ACTION_MS = 6000;

export interface AnnouncementAction {
  label: string;
  run: () => void;
}

export interface Announcement {
  id: number;
  text: string;
  action?: AnnouncementAction;
}

/** Объявления диктору (FR-122): одно текущее сообщение; каждое событие заменяет предыдущее. Объявление с действием гаснет через 6 с. */
export function useAnnouncer(): {
  announcement: Announcement | null;
  announce: (text: string, action?: AnnouncementAction) => void;
  dismiss: () => void;
} {
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const announce = useCallback(
    (text: string, action?: AnnouncementAction) =>
      setAnnouncement((prev) => ({
        id: (prev?.id ?? 0) + 1,
        text,
        ...(action === undefined ? {} : { action }),
      })),
    [],
  );
  const dismiss = useCallback(() => setAnnouncement(null), []);
  const timed = announcement?.action !== undefined ? announcement.id : null;
  useEffect(() => {
    if (timed === null) return;
    const timer = setTimeout(dismiss, ANNOUNCE_ACTION_MS);
    return () => clearTimeout(timer);
  }, [timed, dismiss]);
  return { announcement, announce, dismiss };
}
