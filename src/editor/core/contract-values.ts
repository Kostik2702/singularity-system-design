import { ModelError } from '../../model/ops';
import type { ContractPath } from '../../model/contracts';

/**
 * What a key of a contract holds. The table follows the Zod forms of `model/contracts/forms` without importing
 * them: the heavy entry point stays out of the editor core (FR-124). The enumerations of the forms (HTTP method,
 * gRPC call and status, data operation, field type) are plain text there, so they are `text` here; only the
 * direction of a message is a closed enumeration.
 */
type ValueKind = 'text' | 'boolean' | 'number' | 'direction' | 'list' | 'object';

/** The blocks of fields: a list of `{ id, name, type, required?, description? }`. */
const FIELD_BLOCKS = [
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
const KINDS: ReadonlyMap<string, ValueKind> = new Map<string, ValueKind>([
  ...TEXT_KEYS.map((key): [string, ValueKind] => [key, 'text']),
  ...FIELD_BLOCKS.flatMap((block): [string, ValueKind][] => [
    [block, 'list'],
    [`${block}.name`, 'text'],
    [`${block}.type`, 'text'],
    [`${block}.description`, 'text'],
    [`${block}.required`, 'boolean'],
  ]),
  ['responses.status', 'number'],
  ['direction', 'direction'],
  ['message.direction', 'direction'],
  ['replies.direction', 'direction'],
  ['responses', 'list'],
  ['replies', 'list'],
  ['errors', 'list'],
  ['responsibility', 'object'],
  ['message', 'object'],
  ['request', 'object'],
  ['response', 'object'],
]);

/** The kind of the value the key at the path holds, or null for a key the table does not know (or a path that is no key). */
export function valueKindOf(path: ContractPath): ValueKind | null {
  if (typeof path[path.length - 1] !== 'string') return null;
  const key = path.filter((step): step is string => typeof step === 'string').join('.');
  return KINDS.get(key) ?? null;
}

const isPlainObject = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function fits(kind: ValueKind, value: unknown): boolean {
  switch (kind) {
    case 'text':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'direction':
      return value === 'forward' || value === 'backward';
    case 'list':
      return Array.isArray(value);
    case 'object':
      return isPlainObject(value);
  }
}

/**
 * `setContractValue` takes only a value of the type of its key (7.4): a text, a flag, a number, a direction, a
 * list or an object by the key. `''` and `undefined` clear a key and are the model's to judge. The contents of a
 * list or an object are not checked here: the strict schema of the form reads them. Throws `invalid_path`, as the
 * model does for a path it cannot follow, so the command is refused before anything is written.
 */
export function assertContractValue(path: ContractPath, value: unknown): void {
  if (value === undefined || value === '') return;
  const kind = valueKindOf(path);
  if (kind !== null && !fits(kind, value)) {
    throw new ModelError(
      'invalid_path',
      `The key "${String(path[path.length - 1])}" takes a value of the kind "${kind}"`,
    );
  }
}
