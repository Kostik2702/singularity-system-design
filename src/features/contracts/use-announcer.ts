import { useCallback, useState } from 'react';

export interface Announcement {
  id: number;
  text: string;
}

/** Объявления диктору (FR-122): одно текущее сообщение; каждое событие заменяет предыдущее. */
export function useAnnouncer(): {
  announcement: Announcement | null;
  announce: (text: string) => void;
} {
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const announce = useCallback(
    (text: string) => setAnnouncement((prev) => ({ id: (prev?.id ?? 0) + 1, text })),
    [],
  );
  return { announcement, announce };
}
