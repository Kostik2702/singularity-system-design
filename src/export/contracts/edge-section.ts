import type { ContractsMarkdownLabels } from '@/common/types/export/contracts-labels';
import type { MarkdownBlocks, MarkdownPartsContext } from '@/common/types/export/contracts-parts';
import type {
  EdgeRecords,
  EdgeSectionSource,
  MarkdownQueueMember,
} from '@/common/types/export/contracts-render';
import type { Contract, EdgeEndKey } from '@/common/types/model/contracts/contract';
import type { ContractRead } from '@/common/types/model/contracts/contract-read';
import type { ContractDescription } from '@/common/types/model/contracts/description';
import type { QueueRole } from '@/common/types/model/contracts/queue';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { EDGE_END } from '@/common/constants/model/edge-end';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { QUEUE_ROLE } from '@/common/constants/model/contracts/queue-role';
import { contractsOf } from '@/model/contracts';
import { describeContract, readContract } from '@/model/contracts/forms';
import { edgeArrow, getEdgeType } from '@/model/registry';
import { caption, formParts, text } from './parts';
import {
  append,
  commonParts,
  marks,
  nameOf,
  rawCommonParts,
  responsibility,
} from './render-common';
import { codeSpan, inline, sentence } from './text';

/** Nothing for an edge without contracts. */
export function edgeSection(source: EdgeSectionSource, edge: SchemaEdge): MarkdownBlocks {
  const { labels, doc, names, members } = source;
  const raws = contractsOf(doc, edge.id);

  if (raws.length === 0) {
    return [];
  }

  const context: MarkdownPartsContext = {
    labels,
    endNames: { from: nameOf(names, edge.from.node), to: nameOf(names, edge.to.node) },
  };
  const records: EdgeRecords = { edge, context, blocks: [edgeHeading(names, edge)], list: [] };

  // Each record is read on its own: `readEdgeContracts` hides the content of a repeated id.
  raws.forEach((raw) => addRecord(records, raw, members.get(raw)));
  flushMessages(records);

  return records.blocks;
}

function edgeHeading(names: ReadonlyMap<string, string>, edge: SchemaEdge): string[] {
  const edgeType = getEdgeType(edge.type);
  const arrow = edgeArrow(edge.type);
  const name = inline(edge.name ?? '');
  const head = `${nameOf(names, edge.from.node)} ${arrow} ${nameOf(names, edge.to.node)}, ${inline(edgeType.label)}`;

  return [`### ${name ? `${head}: ${sentence(name)}` : `${head}.`}`];
}

/** A whole contract, or the line of a queue message and the sides it speaks of. */
function addRecord(
  records: EdgeRecords,
  raw: unknown,
  member: MarkdownQueueMember | undefined,
): void {
  const { edge, context } = records;
  const read = readContract(raw);

  if (member === undefined) {
    flushMessages(records);
    append(records.blocks, contract(read, edge, context));

    return;
  }

  records.list.push(messageLine(records, read, member));
  // A message that was not read is here only with a known id and direction, so its role is known.
  const own = responsibility(context, commonParts(read), (end) =>
    (end === EDGE_END.from) === (edge.from.node === member.copy.participantId)
      ? queueRoleLabel(context.labels, member.copy.role)
      : context.labels.queueEnd,
  );

  if (own.length > 0) {
    flushMessages(records);
    append(records.blocks, own);
  }
}

function flushMessages(records: EdgeRecords): void {
  if (records.list.length > 0) {
    records.blocks.push(records.list);
  }

  records.list = [];
}

function contract(
  read: ContractRead,
  edge: SchemaEdge,
  context: MarkdownPartsContext,
): MarkdownBlocks {
  const { labels } = context;
  const description = describeContract(read, edge.type);
  const form = read.isKnown ? read.contract.form : '';
  const heading = `#### ${inline(description.title ?? labels.untitled)}${marks(labels, description, form)}`;

  if (!read.isKnown) {
    const parts = rawCommonParts(read.raw);

    return [
      [heading],
      ...text(labels.description, parts.description),
      ...responsibility(context, parts),
    ];
  }

  const contractData = read.contract;

  return [
    [heading],
    ...signatureBlocks(labels, description),
    ...partyBlocks(context, contractData, description),
    ...text(labels.description, contractData.description),
    ...responsibility(context, contractData, (end) => endRole(labels, contractData, end)),
    ...formParts(context, contractData),
  ];
}

function signatureBlocks(
  labels: ContractsMarkdownLabels,
  description: ContractDescription,
): MarkdownBlocks {
  return description.signature !== '' && description.signature !== description.title
    ? [[`**${labels.signature}:** ${codeSpan(description.signature)}`]]
    : [];
}

function partyBlocks(
  context: MarkdownPartsContext,
  contractData: Contract,
  description: ContractDescription,
): MarkdownBlocks {
  const { labels } = context;
  // Only gRPC has stream marks: the request goes from `from`, the stream of responses comes back from `to`.
  const side = (end: EdgeEndKey): string => {
    const isStreaming =
      end === EDGE_END.from
        ? description.flow?.request.isStream
        : description.flow?.arrows.some(
            (arrow) => arrow.direction === MESSAGE_DIRECTION.backward && arrow.isStream,
          );
    const stream = end === EDGE_END.from ? labels.streamRequests : labels.streamResponses;

    return `- ${context.endNames[end]} (${endRole(labels, contractData, end)}${isStreaming ? `, ${stream}` : ''})`;
  };

  return [caption(labels.parties), [side(EDGE_END.from), side(EDGE_END.to)]];
}

function endRole(labels: ContractsMarkdownLabels, contractData: Contract, end: EdgeEndKey): string {
  if (contractData.form === EDGE_TYPE.websocket) {
    return end === EDGE_END.from ? labels.opensConnection : labels.acceptsConnection;
  }

  if (contractData.form === EDGE_TYPE.async) {
    return (contractData.direction === MESSAGE_DIRECTION.forward) === (end === EDGE_END.from)
      ? labels.sender
      : labels.receiver;
  }

  if (end === EDGE_END.from) {
    return labels.initiator;
  }

  return contractData.form === EDGE_TYPE.data ? labels.storage : labels.provider;
}

/** The role and a link to the description in the queue subsection. */
function messageLine(
  { edge, context }: EdgeRecords,
  read: ContractRead,
  member: MarkdownQueueMember,
): string {
  const { labels } = context;
  const description = describeContract(read, edge.type);
  const shown = shownMessage(labels, read);
  const role = queueRoleLabel(labels, member.copy.role);

  return `- ${role} [${shown}](#${member.anchor})${marks(labels, description, read.isKnown ? read.contract.form : '')}`;
}

function shownMessage(labels: ContractsMarkdownLabels, read: ContractRead): string {
  const unnamed = inline(labels.unnamedMessage);

  if (!read.isKnown || read.contract.form !== EDGE_TYPE.async) {
    return unnamed;
  }

  const name = codeSpan(read.contract.name);
  const channel = codeSpan(read.contract.channel ?? '');

  if (name === '') {
    return unnamed;
  }

  return channel === '' ? name : `${name} @ ${channel}`;
}

function queueRoleLabel(labels: ContractsMarkdownLabels, role: QueueRole): string {
  return role === QUEUE_ROLE.publishes ? labels.publishes : labels.reads;
}
