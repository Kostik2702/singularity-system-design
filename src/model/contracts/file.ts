import * as z from 'zod/mini';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { ParseResult } from '../../common/types/model/schema/parse-result';
import type { SchemaEdge } from '../../common/types/model/schema/schema';
import { reservedKeyIssues, structuralErrors } from '../schema/parse';
import { ContractEnvelopeSchema } from './envelope';

/** Format version of the contracts file. Moves independently of the schema and project versions. */
export const CONTRACTS_FORMAT_VERSION = 1;

/** Write order of the known keys; unknown top-level keys survive and are written after them. */
export const CONTRACTS_FILE_KEYS = ['formatVersion', 'schemaId', 'edges'] as const;

export const ContractsFileSchema: z.ZodMiniType<ContractsFile> = z.looseObject({
  formatVersion: z.literal(CONTRACTS_FORMAT_VERSION),
  schemaId: z.string().check(z.minLength(1)),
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
  return Object.hasOwn(doc.edges, edgeId) ? requireList(doc, edgeId) : NONE;
}

function requireList(doc: ContractsFile, edgeId: string): readonly unknown[] {
  const list = doc.edges[edgeId];

  if (list === undefined) {
    throw new Error(`The entry of edge "${edgeId}" holds no list of contracts`);
  }

  return list;
}

/** Индекс из файла схемы (раздел 3.2.4): безопасное целое ≥ 1, как в схеме; любое другое значение — 0. */
export function contractCount(edge: SchemaEdge): number {
  const n: unknown = edge.contractCount;

  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 ? n : 0;
}
