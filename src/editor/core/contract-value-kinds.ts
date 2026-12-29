import type { ContractValueKind } from '../../common/types/editor/contract-values';
import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import { CONTRACT_VALUE_KIND } from '../../common/constants/editor/contract-value-kind';

/** The blocks of fields: a list of `{ id, name, type, required?, description? }`. */
export const FIELD_BLOCKS = [
  'pathParams',
  'query',
  'headers',
  'body',
  'responses.headers',
  'responses.body',
  'metadata',
  'request.fields',
  'response.fields',
  'message.fields',
  'replies.fields',
  'payload',
  'condition',
  'data',
  'result',
  'input',
  'output',
] as const;

const TEXT_KEYS = [
  'title',
  'description',
  'method',
  'path',
  'contentType',
  'example',
  'service',
  'call',
  'name',
  'channel',
  'operation',
  'object',
  'conditionText',
  'consistency',
  'inputExample',
  'outputExample',
  'responsibility.from',
  'responsibility.to',
  'responses.description',
  'responses.example',
  'request.message',
  'request.example',
  'response.message',
  'response.example',
  'message.name',
  'message.example',
  'replies.name',
  'replies.when',
  'replies.example',
  'errors.code',
  'errors.status',
  'errors.description',
] as const;

/** Keys by their path without the steps of a list (an index or a part id); a key outside the table is not constrained. */
const KINDS: ReadonlyMap<string, ContractValueKind> = new Map<string, ContractValueKind>([
  ...TEXT_KEYS.map((key): [string, ContractValueKind] => [key, CONTRACT_VALUE_KIND.text]),
  ...FIELD_BLOCKS.flatMap((block): [string, ContractValueKind][] => [
    [block, CONTRACT_VALUE_KIND.list],
    [`${block}.name`, CONTRACT_VALUE_KIND.text],
    [`${block}.type`, CONTRACT_VALUE_KIND.text],
    [`${block}.description`, CONTRACT_VALUE_KIND.text],
    [`${block}.required`, CONTRACT_VALUE_KIND.boolean],
  ]),
  ['responses.status', CONTRACT_VALUE_KIND.number],
  ['direction', CONTRACT_VALUE_KIND.direction],
  ['message.direction', CONTRACT_VALUE_KIND.direction],
  ['replies.direction', CONTRACT_VALUE_KIND.direction],
  ['responses', CONTRACT_VALUE_KIND.list],
  ['replies', CONTRACT_VALUE_KIND.list],
  ['errors', CONTRACT_VALUE_KIND.list],
  ['responsibility', CONTRACT_VALUE_KIND.object],
  ['message', CONTRACT_VALUE_KIND.object],
  ['request', CONTRACT_VALUE_KIND.object],
  ['response', CONTRACT_VALUE_KIND.object],
]);

/**
 * The key of the table at the path (without the steps of a list), or null for a path that is no key. A name with a
 * dot is a key outside the table: no key of a step holds one, and joined it would read as two keys of the table.
 */
export function keyOf(path: ContractPath): string | null {
  if (typeof path[path.length - 1] !== 'string') {
    return null;
  }

  const keys = path.filter((step): step is string => typeof step === 'string');

  return keys.some((key) => key.includes('.')) ? null : keys.join('.');
}

/** The kind of the value the key at the path holds, or null for a key the table does not know (or a path that is no key). */
export function valueKindOf(path: ContractPath): ContractValueKind | null {
  const key = keyOf(path);

  return key === null ? null : (KINDS.get(key) ?? null);
}
