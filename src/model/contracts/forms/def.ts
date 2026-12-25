import type { z } from 'zod';
import type { SchemaEdge } from '../../schema/format';
import type { Contract, EdgeEndKey, MessageDirection } from '../types';

export interface CreateContext {
  edge: Pick<SchemaEdge, 'id' | 'type' | 'from' | 'to'>;
  /** Конец-очередь, если ровно один конец связи — Queue (FR-62, FR-68). */
  queueEnd: EdgeEndKey | null;
  newId: () => string;
}
export type MissingPart = string; // ключ обязательной части формы: 'method', 'path', 'service', …
export interface ContractWarning {
  code: string; // 'path_no_slash' | 'duplicate_field' | 'status_range' | 'duplicate_message' | 'queue_conflict' | …
  /** A number is the place of a repeat of a part id (part-step.ts). */
  path: readonly (string | number | { id: string })[];
  params?: Readonly<Record<string, string | number>>;
}
/** Тон тега исхода (ux.md §2.1): success — успешный, neutral — HTTP 1xx/3xx, danger — ошибка. */
export type FlowTone = 'success' | 'neutral' | 'danger';
export interface FlowTag {
  text: string;
  tone: FlowTone;
}
/** Ход контракта для строки B и `Sequence` детали (4.2, К-03). Направления — относительно стрелки связи. */
export interface ContractFlow {
  /** HTTP `POST /path`, gRPC `Метод(Запрос)`, WebSocket — начальное сообщение, Async `Имя @ канал`, Data `операция объект`, Generic — операция. */
  request: { label: string; dir: MessageDirection; dashed: boolean; stream: boolean };
  /** Не больше одной стрелки на направление; теги — по возрастанию кода, полный список (обрезку «+N» делает вид). */
  arrows: readonly { dir: MessageDirection; stream: boolean; tags: readonly FlowTag[] }[];
}
export interface ContractFormDef<C extends Contract> {
  key: C['form'];
  schema: z.ZodType<C>;
  create(ctx: CreateContext): C; // умолчания FR-28
  signature(c: C): string; // FR-12, глоссарий «Подпись»
  outcomes(c: C): { ok: readonly string[]; errors: readonly string[] };
  flow(c: C): ContractFlow; // строка B, Sequence; таблица «Шаги схемы» ux.md §2.2
  missing(c: C): readonly MissingPart[]; // FR-15
  /**
   * FR-34, FR-39, FR-43, FR-45, FR-46, FR-51. The `duplicate_message` code (FR-61) is a warning of the edge,
   * not of one contract: CT-05 raises it, this method never does (like `queue_conflict`).
   */
  warnings(c: C): readonly ContractWarning[];
  examples(c: C): readonly string[]; // для FR-16
}
