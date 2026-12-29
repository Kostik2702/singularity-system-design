import type { ContractsMarkdownLabels } from '../../common/types/export/contracts-labels';
import type {
  MarkdownBlocks,
  MarkdownPartsContext,
} from '../../common/types/export/contracts-parts';
import type {
  ContractCommonParts,
  ContractsMarkdownRenderer,
  MarkdownQueueMember,
} from '../../common/types/export/contracts-render';
import type { Contract, EdgeEndKey } from '../../common/types/model/contracts/contract';
import type { ContractRead } from '../../common/types/model/contracts/contract-read';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { ContractDescription } from '../../common/types/model/contracts/description';
import type { QueueMessageGroup, QueueRole } from '../../common/types/model/contracts/queue';
import type { SchemaEdge, SchemaFile } from '../../common/types/model/schema/schema';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { EDGE_END } from '../../common/constants/model/edge-end';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { QUEUE_ROLE } from '../../common/constants/model/queue-role';
import { NODE_TYPE } from '../../common/constants/model/node-type';
import { contractsOf, groupMembers, queueMembers } from '../../model/contracts';
import { describeContract, readContract } from '../../model/contracts/forms';
import { edgeArrow, getEdgeType } from '../../model/registry';
import { caption, formParts, text } from './parts';
import { anchorId, codeSpan, inline, sentence } from './text';

const mark = (value: string): string => ` (${value})`;

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A part of a wrong type is left out alone (SSD-806). */
function rawCommonParts(raw: unknown): ContractCommonParts {
  if (!isObject(raw)) {
    return {};
  }

  const sides = isObject(raw['responsibility']) ? raw['responsibility'] : {};

  return {
    description: stringOf(raw['description']),
    responsibility: { from: stringOf(sides['from']), to: stringOf(sides['to']) },
  };
}

const commonParts = (read: ContractRead): ContractCommonParts =>
  read.known ? read.contract : rawCommonParts(read.raw);

/** One at a time: `push(...items)` passes every block as an argument, and a long text overflows the stack. */
function append(target: MarkdownBlocks, ...lists: readonly MarkdownBlocks[]): void {
  for (const list of lists) {
    for (const block of list) {
      target.push(block);
    }
  }
}

export function createContractsMarkdown(
  labels: ContractsMarkdownLabels,
): ContractsMarkdownRenderer {
  function marks(d: ContractDescription, form: string): string {
    if (d.flags.unknownForm) {
      return mark(labels.unknownForm);
    }

    const mismatch = d.flags.formMismatch ? mark(`${labels.formMismatch} ${formName(form)}`) : '';

    return `${mismatch}${d.flags.incomplete ? mark(labels.incomplete) : ''}`;
  }

  /** The marks of a queue message: it has no mark of a form that does not match. */
  function queueMarks(d: ContractDescription): string {
    if (d.flags.unknownForm) {
      return mark(labels.unknownForm);
    }

    return d.flags.incomplete ? mark(labels.incomplete) : '';
  }

  const formName = (form: string): string =>
    (labels.forms as Readonly<Record<string, string | undefined>>)[form] ?? inline(form);

  function endRole(c: Contract, end: EdgeEndKey): string {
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

  /** Without `roleOf` the head names the node only: the role of a contract that was not read is unknown. */
  function responsibility(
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
      const head = `${labels.responsibility}: ${ctx.endNames[end]}${role}`;

      append(out, text(head, value));
    }

    return out;
  }

  function nameOf(names: ReadonlyMap<string, string>, id: string): string {
    return names.get(id) ?? inline(id);
  }

  /** A contract of an edge: heading with marks, signature, sides, text parts and the parts of its form. */
  function contract(
    read: ContractRead,
    edge: SchemaEdge,
    ctx: MarkdownPartsContext,
  ): MarkdownBlocks {
    const d = describeContract(read, edge.type);
    const form = read.known ? read.contract.form : '';
    const heading = `#### ${inline(d.title ?? labels.untitled)}${marks(d, form)}`;

    if (!read.known) {
      const parts = rawCommonParts(read.raw);

      return [
        [heading],
        ...text(labels.description, parts.description),
        ...responsibility(ctx, parts),
      ];
    }

    const c = read.contract;
    const signature =
      d.signature !== '' && d.signature !== d.title
        ? [[`**${labels.signature}:** ${codeSpan(d.signature)}`]]
        : [];
    // Only gRPC has stream marks: the request goes from `from`, the stream of responses comes back from `to`.
    const side = (end: EdgeEndKey): string => {
      const streams =
        end === EDGE_END.from
          ? d.flow?.request.stream
          : d.flow?.arrows.some((a) => a.dir === MESSAGE_DIRECTION.backward && a.stream);
      const stream = end === EDGE_END.from ? labels.streamRequests : labels.streamResponses;

      return `- ${ctx.endNames[end]} (${endRole(c, end)}${streams ? `, ${stream}` : ''})`;
    };

    const parties: MarkdownBlocks = [
      caption(labels.parties),
      [side(EDGE_END.from), side(EDGE_END.to)],
    ];

    return [
      [heading],
      ...signature,
      ...parties,
      ...text(labels.description, c.description),
      ...responsibility(ctx, c, (end) => endRole(c, end)),
      ...formParts(ctx, c),
    ];
  }

  /** The line of a queue message on its edge: the role and a link to the description in the queue subsection. */
  function messageLine(read: ContractRead, edge: SchemaEdge, member: MarkdownQueueMember): string {
    const d = describeContract(read, edge.type);
    let shown = inline(labels.unnamedMessage);

    if (read.known && read.contract.form === EDGE_TYPE.async) {
      const name = codeSpan(read.contract.name);
      const channel = codeSpan(read.contract.channel ?? '');

      if (name !== '') {
        shown = channel === '' ? name : `${name} @ ${channel}`;
      }
    }

    const role = member.copy.role === QUEUE_ROLE.publishes ? labels.publishes : labels.reads;

    return `- ${role} [${shown}](#${member.anchor})${marks(d, read.known ? read.contract.form : '')}`;
  }

  function queueRoleLabel(role: QueueRole): string {
    return role === QUEUE_ROLE.publishes ? labels.publishes : labels.reads;
  }

  function edgeSection(
    edge: SchemaEdge,
    doc: ContractsFile,
    names: ReadonlyMap<string, string>,
    members: ReadonlyMap<unknown, MarkdownQueueMember>,
  ): MarkdownBlocks {
    const raws = contractsOf(doc, edge.id);

    if (raws.length === 0) {
      return [];
    }

    const def = getEdgeType(edge.type);
    const arrow = edgeArrow(edge.type);
    const name = inline(edge.name ?? '');
    const head = `${nameOf(names, edge.from.node)} ${arrow} ${nameOf(names, edge.to.node)}, ${inline(def.label)}`;
    const ctx: MarkdownPartsContext = {
      labels,
      endNames: { from: nameOf(names, edge.from.node), to: nameOf(names, edge.to.node) },
    };
    const blocks: MarkdownBlocks = [[`### ${name ? `${head}: ${sentence(name)}` : `${head}.`}`]];
    let list: string[] = [];
    const flush = (): void => {
      if (list.length > 0) {
        blocks.push(list);
      }

      list = [];
    };

    // Each record is read on its own: readEdgeContracts hides the content of a repeated id.
    raws.forEach((raw) => {
      const read = readContract(raw);
      const member = members.get(raw);

      if (member === undefined) {
        flush();
        append(blocks, contract(read, edge, ctx));

        return;
      }

      list.push(messageLine(read, edge, member));
      // A message that was not read is here only with a known id and direction, so its role is known.
      const own = responsibility(ctx, commonParts(read), (end) =>
        (end === EDGE_END.from) === (edge.from.node === member.copy.participantId)
          ? queueRoleLabel(member.copy.role)
          : labels.queueEnd,
      );

      if (own.length > 0) {
        flush();
        append(blocks, own);
      }
    });
    flush();

    return blocks;
  }

  function queueSection(
    schema: SchemaFile,
    names: ReadonlyMap<string, string>,
    queueId: string,
    groups: readonly QueueMessageGroup[],
    samples: ReadonlyMap<QueueMessageGroup, unknown>,
    anchors: ReadonlyMap<QueueMessageGroup, string>,
  ): MarkdownBlocks {
    const blocks: MarkdownBlocks = [[`### ${labels.queue} ${nameOf(names, queueId)}`]];

    for (const group of groups) {
      const read = readContract(samples.get(group));
      const edgeType = schema.edges.find((e) => e.id === group.sample.edgeId)?.type ?? '';
      const d = describeContract(read, edgeType);
      const unnamed = group.key.name.trim() === '';
      const title = unnamed ? labels.unnamedMessage : (d.title ?? labels.untitled);
      const flags = queueMarks(d);
      const conflict = group.conflict ? mark(labels.conflict) : '';

      blocks.push([`#### <a id="${anchors.get(group)}"></a>${inline(title)}${flags}${conflict}`]);

      // The signature of a record that was not read is its form key, which is not printed.
      if (read.known && d.signature !== '' && d.signature !== title) {
        blocks.push([`**${labels.signature}:** ${codeSpan(d.signature)}`]);
      }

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

      if (read.known && read.contract.form === EDGE_TYPE.async) {
        const c = read.contract;
        const edge = schema.edges.find((e) => e.id === group.sample.edgeId);
        const ctx: MarkdownPartsContext = {
          labels,
          endNames: edge
            ? { from: nameOf(names, edge.from.node), to: nameOf(names, edge.to.node) }
            : { from: '', to: '' },
        };

        append(blocks, text(labels.description, c.description), formParts(ctx, c));
      } else if (!read.known) {
        append(blocks, text(labels.description, rawCommonParts(read.raw).description));
      }
    }

    return blocks;
  }

  return {
    render(schema, doc, names) {
      const queueIds = schema.nodes.filter((n) => n.type === NODE_TYPE.queue).map((n) => n.id);
      // Keyed by the record itself, not by its id: an id may repeat on one edge.
      const members = new Map<unknown, MarkdownQueueMember>();
      const samples = new Map<QueueMessageGroup, unknown>();
      // Document order; a repeated anchor (an id joined through '-', a duplicate contract id) gets -2, -3, ...
      const used = new Set<string>();
      const anchors = new Map<QueueMessageGroup, string>();
      const byQueue = new Map<string, readonly QueueMessageGroup[]>();

      for (const queueId of queueIds) {
        // One grouping per queue; group sizes come from it, never from a call per copy.
        const queued = queueMembers(schema, doc, queueId);
        const rawOf = new Map(queued.map((m) => [m.copy, m.raw] as const));
        const groups = groupMembers(queueId, queued);

        byQueue.set(queueId, groups);

        for (const group of groups) {
          const base = anchorId(queueId, group.sample.contractId);
          let anchor = base;

          for (let k = 2; used.has(anchor); k++) {
            anchor = `${base}-${k}`;
          }

          used.add(anchor);
          anchors.set(group, anchor);
          // The first copy that is read: a damaged one must not hide the parts of a whole one.
          const raws = group.copies.map((copy) => rawOf.get(copy));

          samples.set(group, raws.find((raw) => readContract(raw).known) ?? raws[0]);

          for (const copy of group.copies) {
            members.set(rawOf.get(copy), { queueId, anchor, group, copy });
          }
        }
      }

      const body: MarkdownBlocks = [];

      for (const edge of schema.edges) {
        append(body, edgeSection(edge, doc, names, members));
      }

      for (const [queueId, groups] of byQueue) {
        if (groups.length > 0) {
          append(body, queueSection(schema, names, queueId, groups, samples, anchors));
        }
      }

      return body.length === 0 ? [] : [[`## ${labels.section}`], ...body];
    },
  };
}
