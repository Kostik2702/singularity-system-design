import type { EdgeContractRef } from '@/common/types/model/contracts/contract';

export interface AnnouncementAction {
  label: string;
  /** `false` - ничего не отменено: история удержана, экран занят или названный шаг уже не последний. */
  run: () => boolean;
  /** Названный шаг всё ещё последний в истории; `false` - объявление убирается (SSD-808, G-1). */
  stands?: () => boolean;
  /** Удалённый контракт, который вернёт действие: туда идёт фокус с исчезнувшей кнопки (G-12). */
  restores?: EdgeContractRef;
}

export interface Announcement {
  id: number;
  text: string;
  action?: AnnouncementAction;
  /** Только диктору: на экране не видно (SSD-808, G-6). */
  quiet?: boolean;
}

/** An announcement before it gets its number. */
export type AnnouncementContent = Omit<Announcement, 'id'>;

export interface Announcer {
  announcement: Announcement | null;
  announce: (text: string, action?: AnnouncementAction) => void;
  /** Heard by the reader and not seen on screen. */
  announceQuietly: (text: string) => void;
  dismiss: () => void;
  /** Номер последнего объявления: в отрисовке (`last`) и на момент вызова (`spoken`). */
  last: number;
  spoken: () => number;
}

/** A step of the history the reader is to hear about (FR-5). */
export type HistoryStepNotice = Pick<Announcement, 'id' | 'text'>;
