export interface AnnouncementAction {
  label: string;
  /** `false` - ничего не отменено: история удержана, экран занят или названный шаг уже не последний. */
  run: () => boolean;
  /** Названный шаг всё ещё последний в истории; `false` - объявление убирается (SSD-808, G-1). */
  stands?: () => boolean;
  /** Удалённый контракт, который вернёт действие: туда идёт фокус с исчезнувшей кнопки (G-12). */
  restores?: { edgeId: string; contractId: string };
}

export interface Announcement {
  id: number;
  text: string;
  action?: AnnouncementAction;
  /** Только диктору: на экране не видно (SSD-808, G-6). */
  quiet?: boolean;
}
