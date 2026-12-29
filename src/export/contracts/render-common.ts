// What the sections of the edges and of the queues share: names, marks and the parts of any contract.
import type { ContractsMarkdownLabels } from '../../common/types/export/contracts-labels';
import type {
  MarkdownBlocks,
  MarkdownPartsContext,
} from '../../common/types/export/contracts-parts';
import type { ContractCommonParts } from '../../common/types/export/contracts-render';
import type { EdgeEndKey } from '../../common/types/model/contracts/contract';
import type { ContractRead } from '../../common/types/model/contracts/contract-read';
import type { ContractDescription } from '../../common/types/model/contracts/description';
import { EDGE_END } from '../../common/constants/model/edge-end';
import { text } from './parts';
import { inline } from './text';

export const mark = (value: string): string => ` (${value})`;

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A part of a wrong type is left out alone (SSD-806). */
export function rawCommonParts(raw: unknown): ContractCommonParts {
  if (!isObject(raw)) {
    return {};
  }

  const sides = isObject(raw['responsibility']) ? raw['responsibility'] : {};

  return {
    description: stringOf(raw['description']),
    responsibility: { from: stringOf(sides['from']), to: stringOf(sides['to']) },
  };
}

export const commonParts = (read: ContractRead): ContractCommonParts =>
  read.known ? read.contract : rawCommonParts(read.raw);

/** One at a time: `push(...items)` passes every block as an argument, and a long text overflows the stack. */
export function append(target: MarkdownBlocks, ...lists: readonly MarkdownBlocks[]): void {
  for (const list of lists) {
    for (const block of list) {
      target.push(block);
    }
  }
}

export function nameOf(names: ReadonlyMap<string, string>, id: string): string {
  return names.get(id) ?? inline(id);
}

const formName = (labels: ContractsMarkdownLabels, form: string): string =>
  (labels.forms as Readonly<Record<string, string | undefined>>)[form] ?? inline(form);

export function marks(
  labels: ContractsMarkdownLabels,
  d: ContractDescription,
  form: string,
): string {
  if (d.flags.unknownForm) {
    return mark(labels.unknownForm);
  }

  const mismatch = d.flags.formMismatch
    ? mark(`${labels.formMismatch} ${formName(labels, form)}`)
    : '';

  return `${mismatch}${d.flags.incomplete ? mark(labels.incomplete) : ''}`;
}

/** The marks of a queue message: it has no mark of a form that does not match. */
export function queueMarks(labels: ContractsMarkdownLabels, d: ContractDescription): string {
  if (d.flags.unknownForm) {
    return mark(labels.unknownForm);
  }

  return d.flags.incomplete ? mark(labels.incomplete) : '';
}

/** Without `roleOf` the head names the node only: the role of a contract that was not read is unknown. */
export function responsibility(
  ctx: MarkdownPartsContext,
  c: ContractCommonParts,
  roleOf?: (end: EdgeEndKey) => string,
): MarkdownBlocks {
  const out: MarkdownBlocks = [];

  for (const end of [EDGE_END.from, EDGE_END.to] as const) {
    const value = c.responsibility?.[end];

    if (value === undefined) {
      continue;
    }

    const role = roleOf === undefined ? '' : mark(roleOf(end));
    const head = `${ctx.labels.responsibility}: ${ctx.endNames[end]}${role}`;

    append(out, text(head, value));
  }

  return out;
}
