import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type {
  AttachQueueMessageArgs,
  ContractsDraft,
  JoinQueueMessageArgs,
} from '../../common/types/model/contracts/operations';
import type { QueueMember } from '../../common/types/model/contracts/queue';
import type { SchemaGraph } from '../../common/types/model/contracts/selection';
import type { QueueSourceRef } from '../../common/types/model/contracts/queue-source-ref';
import type { RawRecord } from '../../common/types/shared/raw-record';
import { isRawRecord } from '../raw-record';
import { MODEL_OP_ERROR } from '../../common/constants/model/model-op-error';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { ModelError } from '../ops/errors';
import {
  assertEdge,
  assertNewId,
  clone,
  findContract,
  findCopy,
  listOf,
  plain,
  write,
} from './ops-lookup';
import { setContractValue } from './ops-set-value';
import {
  directionFor,
  isNamed,
  isOwnKey,
  memberOf,
  queueEndOf,
  queueMembers,
  sameContent,
  sharedContent,
} from './queue';
import { queueNodeOf } from './queue-member';

/**
 * FR-71: a message of a queue without content of its own takes the content of an existing message of the queue
 * with the same channel and name (the first copy that has any). Nothing is joined when the message has content of
 * its own (the warning stays, nothing is overwritten), when there is no such message, when the message has no name
 * (it is in no group), or when the contract is not a message of a queue. With `path` (the name or the channel) the
 * message is first changed as by `setContractValue`, in the same step (SSD-813), and every copy of the message it
 * has become takes the content, each with its own role and responsibility (FR-74); without it only this record does.
 */
export function joinQueueMessage(
  file: ContractsFile,
  graph: SchemaGraph,
  args: JoinQueueMessageArgs,
): void {
  const draft = file as ContractsDraft;

  if (args.path !== undefined) {
    setContractValue(file, graph, { ...args, path: args.path, value: args.value });
  }

  const edge = assertEdge(graph, args.edgeId);
  const found = findContract(draft, args.edgeId, args.contractId);
  const doc = plain(draft) as ContractsFile;
  const mine = memberOf(edge, queueEndOf(graph, edge), plain(found.raw));

  if (mine === null || !isNamed(mine.name)) {
    return;
  }

  if (!hasNoContent(mine.raw)) {
    return;
  }

  const queueId = queueNodeOf(edge, mine.queueEnd);
  const sameKey = queueMembers(graph, doc, queueId).filter(
    (member) => member.channel === mine.channel && member.name === mine.name,
  );
  const source = sameKey.find((member) => !hasNoContent(member.raw));

  if (source === undefined) {
    return;
  }

  const copies =
    args.path === undefined
      ? [mine]
      : sameKey.filter((member) => sameContent(member.raw, mine.raw));

  for (const member of copies) {
    const own = Object.entries(member.raw).filter(([key]) => isOwnKey(key));

    write(findCopy(draft, member.copy).link, {
      ...Object.fromEntries(own),
      ...clone(sharedContent(source.raw)),
    });
  }
}

/**
 * FR-72: a new message on the edge with the content of an existing message of the same queue, written on the
 * edge `source.edgeId` (another edge of the queue). The role gives the direction by the arrow of the edge; the
 * responsibility is left empty (it is the participant's own).
 */
export function attachQueueMessage(
  file: ContractsFile,
  graph: SchemaGraph,
  args: AttachQueueMessageArgs,
): void {
  const draft = file as ContractsDraft;
  const edge = assertEdge(graph, args.edgeId);
  const queueEnd = queueEndOf(graph, edge);

  if (queueEnd === null) {
    throw new ModelError(
      MODEL_OP_ERROR.notFound,
      `Edge "${args.edgeId}" does not have exactly one Queue end`,
    );
  }

  const queueId = queueNodeOf(edge, queueEnd);
  const source = findSourceMessage(draft, graph, { ...args.source, queueId });
  const list = listOf(draft, args.edgeId);

  assertNewId(list ?? [], args.newId, 'message');
  const created: RawRecord = { id: args.newId, form: EDGE_TYPE.async, name: source.name };

  if (typeof source.raw['channel'] === 'string') {
    created['channel'] = source.raw['channel'];
  }

  created['direction'] = directionFor(args.role, queueEnd);
  Object.assign(created, clone(sharedContent(source.raw)));

  if (list === undefined) {
    draft.edges[args.edgeId] = [created];
  } else {
    list.push(created);
  }
}

/** The message that a new one takes its content from: a named message of the queue `queueId`. */
function findSourceMessage(
  draft: ContractsDraft,
  graph: SchemaGraph,
  { edgeId, contractId, queueId }: QueueSourceRef,
): QueueMember {
  const edge = assertEdge(graph, edgeId);
  const found = findContract(draft, edgeId, contractId);
  const source = memberOf(edge, queueEndOf(graph, edge), plain(found.raw));
  const isInQueue = source !== null && queueNodeOf(edge, source.queueEnd) === queueId;

  // A message without a name shares nothing with anyone: there is no message to attach to.
  if (!isInQueue || !isNamed(source.name)) {
    throw new ModelError(
      MODEL_OP_ERROR.contractNotFound,
      `Contract "${contractId}" is not a message of the queue "${queueId}"`,
    );
  }

  return source;
}

/** Content that counts as nothing: no value, a blank text, an empty list or object (FR-71 «без собственного содержимого»). */
function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) {
    return true;
  }

  if (typeof value === 'string') {
    return value.trim() === '';
  }

  if (Array.isArray(value)) {
    return value.length === 0;
  }

  return isRawRecord(value) && Object.values(value).every(isBlank);
}

function hasNoContent(raw: RawRecord): boolean {
  return Object.values(sharedContent(raw)).every(isBlank);
}
