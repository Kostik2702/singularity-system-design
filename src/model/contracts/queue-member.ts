import type { EdgeEndKey, MessageDirection } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { QueueRole, QueueMember } from '@/common/types/model/contracts/queue';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { isRawRecord } from '@/model/raw-record';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import { EDGE_END } from '@/common/constants/model/edge-end';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { QUEUE_ROLE } from '@/common/constants/model/contracts/queue-role';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { contractsOf } from './file';

/** Exactly one end must be a Queue node. The edge type does not matter: a message stays a member. */
export function queueEndOf(schema: SchemaGraph, edge: SchemaEdge): EdgeEndKey | null {
  return endOf(
    (id) => schema.nodes.some((node) => node.id === id && node.type === NODE_TYPE.queue),
    edge,
  );
}

function endOf(isQueue: (id: string) => boolean, edge: SchemaEdge): EdgeEndKey | null {
  const isFromQueue = isQueue(edge.from.node);
  const isToQueue = isQueue(edge.to.node);

  if (isFromQueue === isToQueue) {
    return null;
  }

  return isFromQueue ? EDGE_END.from : EDGE_END.to;
}

export function queueNodeOf(edge: SchemaEdge, queueEnd: EdgeEndKey): string {
  return queueEnd === EDGE_END.from ? edge.from.node : edge.to.node;
}

/** A message towards the queue end publishes, away from it reads. */
export function queueRole(direction: MessageDirection, queueEnd: EdgeEndKey): QueueRole {
  const isTowardQueue = (direction === MESSAGE_DIRECTION.forward) === (queueEnd === EDGE_END.to);

  return isTowardQueue ? QUEUE_ROLE.publishes : QUEUE_ROLE.reads;
}

export function directionFor(role: QueueRole, queueEnd: EdgeEndKey): MessageDirection {
  const isForward = (role === QUEUE_ROLE.publishes) === (queueEnd === EDGE_END.to);

  return isForward ? MESSAGE_DIRECTION.forward : MESSAGE_DIRECTION.backward;
}

/** Keys that are not part of the shared content. */
export const QUEUE_OWN_KEYS = [
  'id',
  'form',
  'direction',
  'responsibility',
  'channel',
  'name',
] as const;

const IS_IN_ARRAY = true;
const OWN: ReadonlySet<string> = new Set(QUEUE_OWN_KEYS);

export function isOwnKey(key: string): boolean {
  return OWN.has(key);
}

/**
 * Key order does not count, array order does. The `id` of an array item (a part) is left out: it names it
 * inside one copy only. All else is data: `required: false` is not a missing key.
 */
export function canonical(value: unknown, isInArray = false): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonical(item, IS_IN_ARRAY)).join(',')}]`;
  }

  if (isRawRecord(value)) {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined && !(isInArray && key === 'id'))
      .sort();

    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }

  return JSON.stringify(value) ?? 'undefined';
}

/** The copies of a group differ only in part ids, so the i-th part of one is the i-th part of every other. */
export function sharedContent(raw: RawRecord): RawRecord {
  return Object.fromEntries(Object.entries(raw).filter(([key]) => !OWN.has(key)));
}

export function hasSameContent(left: RawRecord, right: RawRecord): boolean {
  return canonical(sharedContent(left)) === canonical(sharedContent(right));
}

export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A message without a name belongs to the queue but to no group: it is edited on its own. */
export function isNamed(name: string): boolean {
  return name.trim() !== '';
}

/** A queue message needs the `async` form, an id and a known direction. */
export function memberOf(
  edge: SchemaEdge,
  queueEnd: EdgeEndKey | null,
  raw: unknown,
): QueueMember | null {
  if (queueEnd === null || !isRawRecord(raw) || raw['form'] !== EDGE_TYPE.async) {
    return null;
  }

  const direction = raw['direction'];
  const id = raw['id'];

  if (typeof id !== 'string' || id === '') {
    return null;
  }

  if (direction !== MESSAGE_DIRECTION.forward && direction !== MESSAGE_DIRECTION.backward) {
    return null;
  }

  const other = queueEnd === EDGE_END.from ? edge.to.node : edge.from.node;

  return {
    edge,
    queueEnd,
    raw,
    copy: {
      edgeId: edge.id,
      contractId: id,
      participantId: other,
      role: queueRole(direction, queueEnd),
    },
    channel: textOf(raw['channel']),
    name: textOf(raw['name']),
  };
}

/** In the order of the edges of the schema, then of the contracts. */
export function queueMembers(
  schema: SchemaGraph,
  contracts: ContractsFile,
  queueId: string,
): QueueMember[] {
  const queues = new Set(
    schema.nodes.filter((node) => node.type === NODE_TYPE.queue).map((node) => node.id),
  );

  return schema.edges.flatMap((edge) => {
    const queueEnd = endAtQueue(edge, queueId, queues);

    return queueEnd === null ? [] : findEdgeMembers(contracts, edge, queueEnd);
  });
}

/** Null when the edge carries none of the queue's messages. */
function endAtQueue(
  edge: SchemaEdge,
  queueId: string,
  queues: ReadonlySet<string>,
): EdgeEndKey | null {
  if (edge.from.node !== queueId && edge.to.node !== queueId) {
    return null;
  }

  const queueEnd = endOf((id) => queues.has(id), edge);

  if (queueEnd === null) {
    return null;
  }

  return queueNodeOf(edge, queueEnd) === queueId ? queueEnd : null;
}

function findEdgeMembers(
  contracts: ContractsFile,
  edge: SchemaEdge,
  queueEnd: EdgeEndKey,
): QueueMember[] {
  const members: QueueMember[] = [];
  const taken = new Set<unknown>();

  for (const [index, raw] of contractsOf(contracts, edge.id).entries()) {
    const member = memberOf(edge, queueEnd, raw);

    if (member !== null) {
      if (taken.has(member.copy.contractId)) {
        member.copy.index = index;
      }

      members.push(member);
    }

    if (isRawRecord(raw)) {
      taken.add(raw['id']);
    }
  }

  return members;
}
