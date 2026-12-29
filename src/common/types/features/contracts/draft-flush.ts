import type { DRAFT_FLUSH_REQUEST } from '@/common/constants/features/draft-flush-request';

/** `hold` / `release` - окно спрашивает о закрытии: пока вопрос открыт, черновик группы больше 1 остаётся в поле. */
export type DraftFlushRequest =
  DraftFlushReason | typeof DRAFT_FLUSH_REQUEST.hold | typeof DRAFT_FLUSH_REQUEST.release;

/**
 * Черновик «Имя»/«Канал» сообщения очереди (Н-2 B, FR-98), когда поле уходит без blur:
 * `save` - Ctrl/Cmd+S (уход с поля без перехода: группа 1 - фиксация, группа больше 1 - вопрос «Переименовать?»);
 * `leave` - закрытие окна (переход: группа 1 - фиксация, группа больше 1 - в документ не попадает, «Вернуть»).
 */
export type DraftFlushReason = typeof DRAFT_FLUSH_REQUEST.save | typeof DRAFT_FLUSH_REQUEST.leave;
