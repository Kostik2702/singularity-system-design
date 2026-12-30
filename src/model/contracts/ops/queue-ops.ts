import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type {
  AttachQueueMessageArgs,
  ContractsDraft,
  JoinQueueMessageArgs,
} from '@/common/types/model/contracts/operations';
import type { QueueMember } from '@/common/types/model/contracts/queue';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { QueueSourceRef } from '@/common/types/model/contracts/queue-source-ref';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { isRawRecord } from '@/model/raw-record';
import { MODEL_OP_ERROR } from '@/common/constants/model/model-op-error';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { ModelError } from '@/model/ops/errors';
import {
  directionFor,
  isNamed,
  isOwnKey,
  memberOf,
  queueEndOf,
  queueMembers,
  hasSameContent,
  sharedContent,
} from '@/model/contracts/queue';
import { queueNodeOf } from '@/model/contracts/queue-member';
import {
  assertEdge,
  assertNewId,
  clone,
  findContract,
  findCopy,
  listOf,
  plain,
  write,
} from './lookup';
import { setContractValue } from './set-value';

/**
 * A message without content of its own takes that of an existing one with its channel and name; own content
 * is never overwritten. `path` (name or channel) is changed first, in one step. See docs/code/model.md.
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
      : sameKey.filter((member) => hasSameContent(member.raw, mine.raw));

  for (const member of copies) {
    const own = Object.entries(member.raw).filter(([key]) => isOwnKey(key));

    write(findCopy(draft, member.copy).link, {
      ...Object.fromEntries(own),
      ...clone(sharedContent(source.raw)),
    });
  }
}

/**
 * A new message on the edge with the content of one on another edge of the queue. The direction follows the
 * arrow; the responsibility stays empty, it is the participant's own.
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

/** What counts as no content of its own. */
function isEmptyContent(value: unknown): boolean {
  if (value === undefined || value === null) {
    return true;
  }

  if (typeof value === 'string') {
    return value.trim() === '';
  }

  if (Array.isArray(value)) {
    return value.length === 0;
  }

  return isRawRecord(value) && Object.values(value).every(isEmptyContent);
}

function hasNoContent(raw: RawRecord): boolean {
  return Object.values(sharedContent(raw)).every(isEmptyContent);
}
