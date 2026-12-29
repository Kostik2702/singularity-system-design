import type * as z from 'zod/mini';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACT_FLOW_TONE } from '@/common/constants/model/contract-flow-tone';
import type { EdgeEndKey, MessageDirection, Contract, ContractFormKey } from './contract';
import type { ContractPath } from './contract-path';

export interface ContractCreateContext {
  edge: Pick<SchemaEdge, 'id' | 'type' | 'from' | 'to'>;
  /** Конец-очередь, если ровно один конец связи — Queue (FR-62, FR-68). */
  queueEnd: EdgeEndKey | null;
  newId: () => string;
}

export type MissingContractPart = string; // ключ обязательной части формы: 'method', 'path', 'service', …

export interface ContractWarning {
  code: string; // 'path_no_slash' | 'duplicate_field' | 'status_range' | 'duplicate_message' | 'queue_conflict' | …
  /** A number is the place of a repeat of a part id (part-step.ts). */
  path: ContractPath;
  params?: Readonly<Record<string, string | number>>;
}

/** Тон тега исхода (ux.md §2.1): success — успешный, neutral — HTTP 1xx/3xx, danger — ошибка. */
export type ContractFlowTone = ValueOf<typeof CONTRACT_FLOW_TONE>;

export interface ContractFlowTag {
  text: string;
  tone: ContractFlowTone;
}

/** Ход контракта для строки B и `Sequence` детали (4.2, К-03). Направления — относительно стрелки связи. */
export interface ContractFlow {
  /** HTTP `POST /path`, gRPC `Метод(Запрос)`, WebSocket — начальное сообщение, Async `Имя @ канал`, Data `операция объект`, Generic — операция. */
  request: ContractFlowRequest;
  /** Не больше одной стрелки на направление; теги — по возрастанию кода, полный список (обрезку «+N» делает вид). */
  arrows: readonly ContractFlowArrow[];
}

export interface ContractFlowRequest {
  label: string;
  dir: MessageDirection;
  dashed: boolean;
  stream: boolean;
}

export interface ContractFlowArrow {
  dir: MessageDirection;
  stream: boolean;
  tags: readonly ContractFlowTag[];
}

export interface ContractFormDef<C extends Contract> {
  key: C['form'];
  schema: z.ZodMiniType<C>;
  create(ctx: ContractCreateContext): C; // умолчания FR-28
  signature(c: C): string; // FR-12, глоссарий «Подпись»
  outcomes(c: C): ContractOutcomes;
  flow(c: C): ContractFlow; // строка B, Sequence; таблица «Шаги схемы» ux.md §2.2
  missing(c: C): readonly MissingContractPart[]; // FR-15
  /**
   * FR-34, FR-39, FR-43, FR-45, FR-46, FR-51. The `duplicate_message` code (FR-61) is a warning of the edge,
   * not of one contract: CT-05 raises it, this method never does (like `queue_conflict`).
   */
  warnings(c: C): readonly ContractWarning[];
  examples(c: C): readonly string[]; // для FR-16
}

export interface ContractOutcomes {
  ok: readonly string[];
  errors: readonly string[];
}

/** The contract of one form. */
export type ContractOfForm<K extends ContractFormKey> = Extract<Contract, Record<'form', K>>;

/** The definition of every form, under the key of the form. */
export type ContractFormTable = {
  readonly [K in ContractFormKey]: ContractFormDef<ContractOfForm<K>>;
};
