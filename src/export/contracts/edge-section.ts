import type { ContractsMarkdownLabels } from '../../common/types/export/contracts-labels';
import type {
  MarkdownBlocks,
  MarkdownPartsContext,
} from '../../common/types/export/contracts-parts';
import type {
  EdgeRecords,
  EdgeSectionSource,
  MarkdownQueueMember,
} from '../../common/types/export/contracts-render';
import type { Contract, EdgeEndKey } from '../../common/types/model/contracts/contract';
import type { ContractRead } from '../../common/types/model/contracts/contract-read';
import type { ContractDescription } from '../../common/types/model/contracts/description';
import type { QueueRole } from '../../common/types/model/contracts/queue';
import type { SchemaEdge } from '../../common/types/model/schema/schema';
import { EDGE_END } from '../../common/constants/model/edge-end';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { QUEUE_ROLE } from '../../common/constants/model/queue-role';
import { contractsOf } from '../../model/contracts';
import { describeContract, readContract } from '../../model/contracts/forms';
import { edgeArrow, getEdgeType } from '../../model/registry';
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

/** The subsection of one edge; nothing for an edge without contracts. */
export function edgeSection(source: EdgeSectionSource, edge: SchemaEdge): MarkdownBlocks {
  const { labels, doc, names, members } = source;
  const raws = contractsOf(doc, edge.id);

  if (raws.length === 0) {
    return [];
  }

  const ctx: MarkdownPartsContext = {
    labels,
    endNames: { from: nameOf(names, edge.from.node), to: nameOf(names, edge.to.node) },
  };
  const records: EdgeRecords = { edge, ctx, blocks: [edgeHeading(names, edge)], list: [] };

  // Each record is read on its own: readEdgeContracts hides the content of a repeated id.
  raws.forEach((raw) => addRecord(records, raw, members.get(raw)));
  flushMessages(records);

  return records.blocks;
}

function edgeHeading(names: ReadonlyMap<string, string>, edge: SchemaEdge): string[] {
  const def = getEdgeType(edge.type);
  const arrow = edgeArrow(edge.type);
  const name = inline(edge.name ?? '');
  const head = `${nameOf(names, edge.from.node)} ${arrow} ${nameOf(names, edge.to.node)}, ${inline(def.label)}`;

  return [`### ${name ? `${head}: ${sentence(name)}` : `${head}.`}`];
}

/** A record of the edge: a whole contract, or the line of a queue message and the sides it speaks of. */
function addRecord(
  records: EdgeRecords,
  raw: unknown,
  member: MarkdownQueueMember | undefined,
): void {
  const { edge, ctx } = records;
  const read = readContract(raw);

  if (member === undefined) {
    flushMessages(records);
    append(records.blocks, contract(read, edge, ctx));

    return;
  }

  records.list.push(messageLine(ctx.labels, read, edge, member));
  // A message that was not read is here only with a known id and direction, so its role is known.
  const own = responsibility(ctx, commonParts(read), (end) =>
    (end === EDGE_END.from) === (edge.from.node === member.copy.participantId)
      ? queueRoleLabel(ctx.labels, member.copy.role)
      : ctx.labels.queueEnd,
  );

  if (own.length > 0) {
    flushMessages(records);
    append(records.blocks, own);
  }
}

/** Ends the list of message lines that is being collected. */
function flushMessages(records: EdgeRecords): void {
  if (records.list.length > 0) {
    records.blocks.push(records.list);
  }

  records.list = [];
}

/** A contract of an edge: heading with marks, signature, sides, text parts and the parts of its form. */
function contract(read: ContractRead, edge: SchemaEdge, ctx: MarkdownPartsContext): MarkdownBlocks {
  const { labels } = ctx;
  const d = describeContract(read, edge.type);
  const form = read.known ? read.contract.form : '';
  const heading = `#### ${inline(d.title ?? labels.untitled)}${marks(labels, d, form)}`;

  if (!read.known) {
    const parts = rawCommonParts(read.raw);

    return [
      [heading],
      ...text(labels.description, parts.description),
      ...responsibility(ctx, parts),
    ];
  }

  const c = read.contract;

  return [
    [heading],
    ...signatureBlocks(labels, d),
    ...partyBlocks(ctx, c, d),
    ...text(labels.description, c.description),
    ...responsibility(ctx, c, (end) => endRole(labels, c, end)),
    ...formParts(ctx, c),
  ];
}

function signatureBlocks(labels: ContractsMarkdownLabels, d: ContractDescription): MarkdownBlocks {
  return d.signature !== '' && d.signature !== d.title
    ? [[`**${labels.signature}:** ${codeSpan(d.signature)}`]]
    : [];
}

/** The two sides of a contract with their roles. */
function partyBlocks(
  ctx: MarkdownPartsContext,
  c: Contract,
  d: ContractDescription,
): MarkdownBlocks {
  const { labels } = ctx;
  // Only gRPC has stream marks: the request goes from `from`, the stream of responses comes back from `to`.
  const side = (end: EdgeEndKey): string => {
    const streams =
      end === EDGE_END.from
        ? d.flow?.request.stream
        : d.flow?.arrows.some((a) => a.dir === MESSAGE_DIRECTION.backward && a.stream);
    const stream = end === EDGE_END.from ? labels.streamRequests : labels.streamResponses;

    return `- ${ctx.endNames[end]} (${endRole(labels, c, end)}${streams ? `, ${stream}` : ''})`;
  };

  return [caption(labels.parties), [side(EDGE_END.from), side(EDGE_END.to)]];
}

function endRole(labels: ContractsMarkdownLabels, c: Contract, end: EdgeEndKey): string {
  if (c.form === EDGE_TYPE.websocket) {
    return end === EDGE_END.from ? labels.opensConnection : labels.acceptsConnection;
  }

  if (c.form === EDGE_TYPE.async) {
    return (c.direction === MESSAGE_DIRECTION.forward) === (end === EDGE_END.from)
      ? labels.sender
      : labels.receiver;
  }

  if (end === EDGE_END.from) {
    return labels.initiator;
  }

  return c.form === EDGE_TYPE.data ? labels.storage : labels.provider;
}

/** The line of a queue message on its edge: the role and a link to the description in the queue subsection. */
function messageLine(
  labels: ContractsMarkdownLabels,
  read: ContractRead,
  edge: SchemaEdge,
  member: MarkdownQueueMember,
): string {
  const d = describeContract(read, edge.type);
  const shown = shownMessage(labels, read);
  const role = queueRoleLabel(labels, member.copy.role);

  return `- ${role} [${shown}](#${member.anchor})${marks(labels, d, read.known ? read.contract.form : '')}`;
}

/** The name and the channel of a message; without a name it is the unnamed one. */
function shownMessage(labels: ContractsMarkdownLabels, read: ContractRead): string {
  const unnamed = inline(labels.unnamedMessage);

  if (!read.known || read.contract.form !== EDGE_TYPE.async) {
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
