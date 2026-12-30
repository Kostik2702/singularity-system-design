import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Announcement,
  AnnouncementAction,
  AnnouncementContent,
  Announcer,
} from '@/common/types/features/contracts/announcer';
import { useTranslation } from '@/i18n';

/** A notice with an action stays as long as the "Contract deleted" one. */
export const ANNOUNCE_ACTION_MS = 6000;

export function useAnnouncer(): Announcer {
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [last, setLast] = useState(0);
  const { language } = useTranslation().i18n;
  const [heardIn, setHeardIn] = useState(language);

  // The stored text is in the old language. Dropped during render, not in an effect,
  // so that no frame shows it under the new one.
  if (heardIn !== language) {
    setHeardIn(language);
    setAnnouncement(null);
  }

  // An id never repeats, even after `dismiss`: each announcement becomes a new node.
  const count = useRef(0);
  const show = useCallback((content: AnnouncementContent) => {
    const id = ++count.current;

    setLast(id);
    setAnnouncement({ id, ...content });
  }, []);
  const announce = useCallback(
    (text: string, action?: AnnouncementAction) => {
      const content: AnnouncementContent = { text };

      if (action !== undefined) {
        content.action = action;
      }

      show(content);
    },
    [show],
  );
  const announceQuietly = useCallback((text: string) => show({ text, isQuiet: true }), [show]);
  const dismiss = useCallback(() => setAnnouncement(null), []);
  const spoken = useCallback(() => count.current, []);
  const timed = announcement?.action === undefined ? null : announcement.id;

  useEffect(() => {
    if (timed === null) {
      return;
    }

    const timer = setTimeout(dismiss, ANNOUNCE_ACTION_MS);

    return () => clearTimeout(timer);
  }, [timed, dismiss]);

  return { announcement, announce, announceQuietly, dismiss, last, spoken };
}
