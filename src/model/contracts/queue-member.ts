import type { EdgeEndKey, MessageDirection } from '../../common/types/model/contracts/contract';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { QueueRole, QueueMember } from '../../common/types/model/contracts/queue';
import type { SchemaGraph } from '../../common/types/model/contracts/selection';
import type { SchemaEdge } from '../../common/types/model/schema/schema';
import type { RawRecord } from '../../common/types/shared/raw-record';
import { NODE_TYPE } from '../../common/constants/model/node-type';
import { EDGE_END } from '../../common/constants/model/edge-end';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { QUEUE_ROLE } from '../../common/constants/model/queue-role';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { contractsOf } from './file';

// What one message of a queue is: the queue end of its edge, its role, its shared content; queue.ts groups them.

/**
 * Which end of the edge is the queue: exactly one end must be a node of type Queue (FR-62, FR-68).
 * The edge type does not matter: a message stays a member after the edge becomes HTTP (А-03).
 */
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

/** The node at the queue end of the edge. */
export function queueNodeOf(edge: SchemaEdge, queueEnd: EdgeEndKey): string {
  return queueEnd === EDGE_END.from ? edge.from.node : edge.to.node;
}

/** The message goes to the queue end: it publishes; away from it: it reads (FR-68). */
export function queueRole(direction: MessageDirection, queueEnd: EdgeEndKey): QueueRole {
  const isTowardQueue = (direction === MESSAGE_DIRECTION.forward) === (queueEnd === EDGE_END.to);

  return isTowardQueue ? QUEUE_ROLE.publishes : QUEUE_ROLE.reads;
}

export function directionFor(role: QueueRole, queueEnd: EdgeEndKey): MessageDirection {
  const isForward = (role === QUEUE_ROLE.publishes) === (queueEnd === EDGE_END.to);

  return isForward ? MESSAGE_DIRECTION.forward : MESSAGE_DIRECTION.backward;
}

/** Ключи сообщения, не входящие в общее содержимое (FR-70). */
export const QUEUE_OWN_KEYS = [
  'id',
  'form',
  'direction',
  'responsibility',
  'channel',
  'name',
] as const;

export function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const IS_IN_ARRAY = true;
const OWN: ReadonlySet<string> = new Set(QUEUE_OWN_KEYS);

export function isOwnKey(key: string): boolean {
  return OWN.has(key);
}

/**
 * A text that does not depend on the order of the keys of objects; the order of arrays counts. The key `id` of
 * an item of an array (the id of a part) is left out: it names a part inside one copy and says nothing about the
 * data (SSD-526, owner decision). Everything else is compared as data: `required: false` is not a missing key,
 * an empty list is not a missing block, a text is exact.
 */
export function canonical(value: unknown, isInArray = false): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonical(item, IS_IN_ARRAY)).join(',')}]`;
  }

  if (isRecord(value)) {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined && !(isInArray && key === 'id'))
      .sort();

    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }

  return JSON.stringify(value) ?? 'undefined';
}

/**
 * The shared content of a message: every key but the own ones (FR-70). The copies of one group have equal content
 * apart from the ids of the parts, so the i-th part of one copy is the i-th part of every other.
 */
export function sharedContent(raw: RawRecord): RawRecord {
  return Object.fromEntries(Object.entries(raw).filter(([key]) => !OWN.has(key)));
}

export function sameContent(left: RawRecord, right: RawRecord): boolean {
  return canonical(sharedContent(left)) === canonical(sharedContent(right));
}

export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * A message of a queue is shared by its name. Without one (empty, blank or absent) it is a message of the queue
 * (it shows in the slice of its edge, FR-69) but belongs to no group: it is edited on its own.
 */
export function isNamed(name: string): boolean {
  return name.trim() !== '';
}

/** A raw contract that could be a message of a queue: `async` form, an id, a known direction. */
export function memberOf(
  edge: SchemaEdge,
  queueEnd: EdgeEndKey | null,
  raw: unknown,
): QueueMember | null {
  if (queueEnd === null || !isRecord(raw) || raw['form'] !== EDGE_TYPE.async) {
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

/** The messages on the edges of one queue, in the order of the edges of the schema, then of the contracts. */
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

/** The end of the edge where the queue `queueId` is; null when the edge carries none of its messages. */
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

    if (isRecord(raw)) {
      taken.add(raw['id']);
    }
  }

  return members;
}
