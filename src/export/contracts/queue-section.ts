import type { MarkdownBlocks, MarkdownPartsContext } from '@/common/types/export/contracts-parts';
import type { QueueSectionSource } from '@/common/types/export/contracts-render';
import type { ContractRead } from '@/common/types/model/contracts/contract-read';
import type { QueueMessageGroup, QueueRole } from '@/common/types/model/contracts/queue';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { QUEUE_ROLE } from '@/common/constants/model/contracts/queue-role';
import { describeContract, readContract } from '@/model/contracts/forms';
import { formParts, text } from './parts';
import { append, mark, nameOf, queueMarks, rawCommonParts } from './render-common';
import { codeSpan, inline } from './text';

/** Each message of the queue is described once. */
export function queueSection(
  source: QueueSectionSource,
  queueId: string,
  groups: readonly QueueMessageGroup[],
): MarkdownBlocks {
  const { labels, names } = source;
  const blocks: MarkdownBlocks = [[`### ${labels.queue} ${nameOf(names, queueId)}`]];

  for (const group of groups) {
    addMessage(source, blocks, group);
  }

  return blocks;
}

function addMessage(
  source: QueueSectionSource,
  blocks: MarkdownBlocks,
  group: QueueMessageGroup,
): void {
  const { labels, schema, samples, anchors } = source;
  const read = readContract(samples.get(group));
  const edgeType = schema.edges.find((edge) => edge.id === group.sample.edgeId)?.type ?? '';
  const description = describeContract(read, edgeType);
  const isUnnamed = group.key.name.trim() === '';
  const title = isUnnamed ? labels.unnamedMessage : (description.title ?? labels.untitled);
  const flags = queueMarks(labels, description);
  const conflict = group.hasConflict ? mark(labels.conflict) : '';

  blocks.push([`#### <a id="${anchors.get(group)}"></a>${inline(title)}${flags}${conflict}`]);

  // The signature of a record that was not read is its form key, which is not printed.
  if (read.isKnown && description.signature !== '' && description.signature !== title) {
    blocks.push([`**${labels.signature}:** ${codeSpan(description.signature)}`]);
  }

  addParticipants(source, blocks, group);
  append(blocks, messageParts(source, read, group));
}

/** A role nobody has is left out. */
function addParticipants(
  { labels, names }: QueueSectionSource,
  blocks: MarkdownBlocks,
  group: QueueMessageGroup,
): void {
  const people = (role: QueueRole): string =>
    [
      ...new Set(
        group.copies
          .filter((copy) => copy.role === role)
          .map((copy) => nameOf(names, copy.participantId)),
      ),
    ].join(', ');

  for (const [role, heading] of [
    [QUEUE_ROLE.publishes, labels.publishers],
    [QUEUE_ROLE.reads, labels.readers],
  ] as const) {
    const list = people(role);

    if (list !== '') {
      blocks.push([`**${heading}:** ${list}`]);
    }
  }
}

function messageParts(
  { labels, schema, names }: QueueSectionSource,
  read: ContractRead,
  group: QueueMessageGroup,
): MarkdownBlocks {
  if (!read.isKnown) {
    return text(labels.description, rawCommonParts(read.raw).description);
  }

  if (read.contract.form !== EDGE_TYPE.async) {
    return [];
  }

  const contract = read.contract;
  const edge = schema.edges.find((candidate) => candidate.id === group.sample.edgeId);
  const context: MarkdownPartsContext = {
    labels,
    endNames: edge
      ? { from: nameOf(names, edge.from.node), to: nameOf(names, edge.to.node) }
      : { from: '', to: '' },
  };

  return [...text(labels.description, contract.description), ...formParts(context, contract)];
}
