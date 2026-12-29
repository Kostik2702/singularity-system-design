import { z } from 'zod';
import type { SchemaEdge } from '../schema/format';
import { reservedKeyIssues, structuralErrors, type ParseResult } from '../schema/parse';
import { ContractEnvelopeSchema } from './envelope';

/** Format version of the contracts file. Moves independently of the schema and project versions. */
export const CONTRACTS_FORMAT_VERSION = 1;

/** Write order of the known keys; unknown top-level keys survive and are written after them. */
export const CONTRACTS_FILE_KEYS = ['formatVersion', 'schemaId', 'edges'] as const;

export interface ContractsFile {
  formatVersion: typeof CONTRACTS_FORMAT_VERSION;
  /** Id схемы-хозяина; сверяется при чтении. */
  schemaId: string;
  /** Ключ — id связи; у связи без контрактов ключа нет. Пишется по id в порядке кодовых единиц. */
  edges: Readonly<Record<string, readonly unknown[]>>;
  /** Незнакомые ключи верхнего уровня сохраняются. */
  [unknown: string]: unknown;
}

export const ContractsFileSchema: z.ZodType<ContractsFile> = z.looseObject({
  formatVersion: z.literal(CONTRACTS_FORMAT_VERSION),
  schemaId: z.string().min(1),
  edges: z.record(z.string(), ContractEnvelopeSchema),
});

/** Разбор после JSON и миграций: оболочка + запрет ключа `__proto__` по всему файлу. */
export function parseContractsFile(input: unknown): ParseResult<ContractsFile> {
  const keyIssues = reservedKeyIssues(input);
  const parsed = ContractsFileSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, errors: [...keyIssues, ...structuralErrors(parsed.error)] };
  }

  if (keyIssues.length > 0) {
    return { ok: false, errors: keyIssues };
  }

  return { ok: true, data: parsed.data, warnings: [] };
}

export function emptyContractsFile(schemaId: string): ContractsFile {
  return { formatVersion: CONTRACTS_FORMAT_VERSION, schemaId, edges: {} };
}

const NONE: readonly unknown[] = Object.freeze([]);

/** Контракты связи как в файле; у связи без записи — общий пустой список. */
export function contractsOf(doc: ContractsFile, edgeId: string): readonly unknown[] {
  return Object.hasOwn(doc.edges, edgeId) ? doc.edges[edgeId]! : NONE;
}

/** Индекс из файла схемы (раздел 3.2.4): безопасное целое ≥ 1, как в схеме; любое другое значение — 0. */
export function contractCount(edge: SchemaEdge): number {
  const n: unknown = edge.contractCount;

  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 ? n : 0;
}
