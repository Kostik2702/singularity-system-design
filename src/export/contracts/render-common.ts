import type { ContractsMarkdownLabels } from '@/common/types/export/contracts-labels';
import type { MarkdownBlocks, MarkdownPartsContext } from '@/common/types/export/contracts-parts';
import type { ContractCommonParts } from '@/common/types/export/contracts-render';
import type { EdgeEndKey } from '@/common/types/model/contracts/contract';
import type { ContractRead } from '@/common/types/model/contracts/contract-read';
import type { ContractDescription } from '@/common/types/model/contracts/description';
import { EDGE_END } from '@/common/constants/model/edge-end';
import { isRawRecord } from '@/model';
import { text } from './parts';
import { inline } from './text';

export function mark(value: string): string {
  return ` (${value})`;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** A part of a wrong type is left out alone. */
export function rawCommonParts(raw: unknown): ContractCommonParts {
  if (!isRawRecord(raw)) {
    return {};
  }

  const sides = isRawRecord(raw['responsibility']) ? raw['responsibility'] : {};

  return {
    description: stringOf(raw['description']),
    responsibility: { from: stringOf(sides['from']), to: stringOf(sides['to']) },
  };
}

export function commonParts(read: ContractRead): ContractCommonParts {
  return read.isKnown ? read.contract : rawCommonParts(read.raw);
}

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

function formName(labels: ContractsMarkdownLabels, form: string): string {
  return (labels.forms as Readonly<Record<string, string | undefined>>)[form] ?? inline(form);
}

export function marks(
  labels: ContractsMarkdownLabels,
  description: ContractDescription,
  form: string,
): string {
  if (description.flags.isUnknownForm) {
    return mark(labels.unknownForm);
  }

  const mismatch = description.flags.hasFormMismatch
    ? mark(`${labels.formMismatch} ${formName(labels, form)}`)
    : '';

  return `${mismatch}${description.flags.isIncomplete ? mark(labels.incomplete) : ''}`;
}

/** A queue message has no mark of a form that does not match. */
export function queueMarks(
  labels: ContractsMarkdownLabels,
  description: ContractDescription,
): string {
  if (description.flags.isUnknownForm) {
    return mark(labels.unknownForm);
  }

  return description.flags.isIncomplete ? mark(labels.incomplete) : '';
}

/** Without `roleOf` the head names the node only: the role of a contract that was not read is unknown. */
export function responsibility(
  context: MarkdownPartsContext,
  contract: ContractCommonParts,
  roleOf?: (end: EdgeEndKey) => string,
): MarkdownBlocks {
  const out: MarkdownBlocks = [];

  for (const end of [EDGE_END.from, EDGE_END.to] as const) {
    const value = contract.responsibility?.[end];

    if (value === undefined) {
      continue;
    }

    const role = roleOf === undefined ? '' : mark(roleOf(end));
    const head = `${context.labels.responsibility}: ${context.endNames[end]}${role}`;

    append(out, text(head, value));
  }

  return out;
}
