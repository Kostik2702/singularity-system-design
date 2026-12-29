import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Announcement,
  AnnouncementAction,
  AnnouncementContent,
  Announcer,
} from '../../common/types/features/contracts/announcer';
import { useTranslation } from '../../i18n';

/** Срок объявления с действием: как у «Контракт удалён» (ux.md §2.5, решение SSD-532). */
export const ANNOUNCE_ACTION_MS = 6000;

/**
 * Объявления диктору (FR-122): одно текущее сообщение; каждое событие заменяет предыдущее. Объявление с действием гаснет
 * через 6 с, любое - при смене языка: оно запомнено готовой строкой прежнего языка (SSD-900).
 */
export function useAnnouncer(): Announcer {
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [last, setLast] = useState(0);
  const { language } = useTranslation().i18n;
  const [heardIn, setHeardIn] = useState(language);

  // в самой отрисовке, чтобы не было кадра с новым языком и прежней строкой
  if (heardIn !== language) {
    setHeardIn(language);
    setAnnouncement(null);
  }

  // номер не повторяется и после `dismiss`: по нему объявление становится новым узлом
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
  const announceQuietly = useCallback((text: string) => show({ text, quiet: true }), [show]);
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
