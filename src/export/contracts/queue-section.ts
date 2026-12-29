import type {
  MarkdownBlocks,
  MarkdownPartsContext,
} from '../../common/types/export/contracts-parts';
import type { QueueSectionSource } from '../../common/types/export/contracts-render';
import type { ContractRead } from '../../common/types/model/contracts/contract-read';
import type { QueueMessageGroup, QueueRole } from '../../common/types/model/contracts/queue';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { QUEUE_ROLE } from '../../common/constants/model/queue-role';
import { describeContract, readContract } from '../../model/contracts/forms';
import { formParts, text } from './parts';
import { append, mark, nameOf, queueMarks, rawCommonParts } from './render-common';
import { codeSpan, inline } from './text';

/** The subsection of one queue: its messages, each described once. */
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
  const edgeType = schema.edges.find((e) => e.id === group.sample.edgeId)?.type ?? '';
  const d = describeContract(read, edgeType);
  const unnamed = group.key.name.trim() === '';
  const title = unnamed ? labels.unnamedMessage : (d.title ?? labels.untitled);
  const flags = queueMarks(labels, d);
  const conflict = group.conflict ? mark(labels.conflict) : '';

  blocks.push([`#### <a id="${anchors.get(group)}"></a>${inline(title)}${flags}${conflict}`]);

  // The signature of a record that was not read is its form key, which is not printed.
  if (read.known && d.signature !== '' && d.signature !== title) {
    blocks.push([`**${labels.signature}:** ${codeSpan(d.signature)}`]);
  }

  addParticipants(source, blocks, group);
  append(blocks, messageParts(source, read, group));
}

/** Who publishes the message and who reads it; a role nobody has is left out. */
function addParticipants(
  { labels, names }: QueueSectionSource,
  blocks: MarkdownBlocks,
  group: QueueMessageGroup,
): void {
  const people = (role: QueueRole): string =>
    [
      ...new Set(
        group.copies.filter((c) => c.role === role).map((c) => nameOf(names, c.participantId)),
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
  if (!read.known) {
    return text(labels.description, rawCommonParts(read.raw).description);
  }

  if (read.contract.form !== EDGE_TYPE.async) {
    return [];
  }

  const c = read.contract;
  const edge = schema.edges.find((e) => e.id === group.sample.edgeId);
  const ctx: MarkdownPartsContext = {
    labels,
    endNames: edge
      ? { from: nameOf(names, edge.from.node), to: nameOf(names, edge.to.node) }
      : { from: '', to: '' },
  };

  return [...text(labels.description, c.description), ...formParts(ctx, c)];
}
