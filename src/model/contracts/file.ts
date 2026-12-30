import * as zod from 'zod/mini';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ParseResult } from '@/common/types/model/schema/parse-result';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { reservedKeyIssues, structuralErrors } from '@/model/schema/parse';
import { ContractEnvelopeSchema } from './envelope';

/** Moves independently of the schema and project versions. */
export const CONTRACTS_FORMAT_VERSION = 1;

/** Write order; unknown top-level keys survive and are written after them. */
export const CONTRACTS_FILE_KEYS = ['formatVersion', 'schemaId', 'edges'] as const;

export const ContractsFileSchema: zod.ZodMiniType<ContractsFile> = zod.looseObject({
  formatVersion: zod.literal(CONTRACTS_FORMAT_VERSION),
  schemaId: zod.string().check(zod.minLength(1)),
  edges: zod.record(zod.string(), ContractEnvelopeSchema),
});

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

/** An edge without an entry gets the shared empty list. */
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

/** The index in the schema file: a safe integer of 1 or more, as in the schema; anything else is 0. */
export function contractCount(edge: SchemaEdge): number {
  const count: unknown = edge.contractCount;

  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 1 ? count : 0;
}
