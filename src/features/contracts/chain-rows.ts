import type {
  ChainArrow,
  ContractListRow,
  ContractPeerCopy,
  ContractRowStep,
  PublisherText,
} from '@/common/types/features/contracts/rows';
import type { ContractsSlice, EdgeEndInfo } from '@/common/types/features/contracts/slice';
import type { ChainItem } from '@/common/types/model/contracts/chain';
import type { ContractRead } from '@/common/types/model/contracts/contract-read';
import type { QueueCopy } from '@/common/types/model/contracts/queue';
import { QUEUE_ROLE } from '@/common/constants/model/contracts/queue-role';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { CONTRACT_FORMS, describeContract } from '@/model/contracts/forms';
import {
  contractIdOf,
  duplicatesOf,
  hasOwnId,
  isDuplicateIdRead,
  readEdge,
  rowKeyOf,
} from './records';

export function chainRow(
  slice: ContractsSlice,
  item: ChainItem,
  lanes: readonly EdgeEndInfo[],
): ContractListRow | null {
  const [first, second] = slice.edges;
  const publisherEdge = slice.edges.find((edge) => edge.id === item.publisher.edgeId);

  if (first === undefined || second === undefined || publisherEdge === undefined) {
    return null;
  }

  const reads = readEdge(publisherEdge);
  const index = publisherPlace(reads, item.publisher);
  const read = reads[index];

  if (read === undefined) {
    return null;
  }

  const { description, label } = publisherText(read, publisherEdge.type, item);
  const steps = chainSteps(label, publisherEdge.id === first.id);

  return {
    key: rowKeyOf(publisherEdge.id, read, index),
    contractId: item.publisher.contractId,
    index,
    edgeId: publisherEdge.id,
    read,
    description,
    hasDuplicateId: isDuplicateIdRead(read),
    isDuplicateMessage: duplicatesOf(publisherEdge).has(index),
    lanes,
    steps,
    role: QUEUE_ROLE.publishes,
    peer: peerOf(item.reader),
  };
}

// A copy has `index` only for a repeated id: then nothing but the place names its record.
function publisherPlace(reads: readonly ContractRead[], publisher: QueueCopy): number {
  return (
    publisher.index ??
    reads.findIndex((read, i) => hasOwnId(read) && contractIdOf(read, i) === publisher.contractId)
  );
}

function publisherText(read: ContractRead, edgeType: string, item: ChainItem): PublisherText {
  const description = describeContract(read, edgeType);

  // A repeated id is not read by its form: the name and the channel come from the message itself.
  if (!isDuplicateIdRead(read)) {
    return { description, label: description.flow?.request.label ?? description.signature };
  }

  const label = CONTRACT_FORMS.async.signature({
    ...item.key,
    id: item.publisher.contractId,
    form: EDGE_TYPE.async,
    direction: MESSAGE_DIRECTION.forward,
  });

  return { description: { ...description, title: description.title ?? label }, label };
}

/** Lane 0 is the participant of the first connection: a publisher on the other one points back. */
function chainSteps(label: string, isOnFirst: boolean): ContractRowStep[] {
  const [start, queue, end] = isOnFirst ? ([0, 1, 2] as const) : ([2, 1, 0] as const);

  return [
    chainStep({ key: 'publish', from: start, to: queue, label, role: QUEUE_ROLE.publishes }),
    chainStep({ key: 'read', from: queue, to: end, label: '', role: QUEUE_ROLE.reads }),
  ];
}

function chainStep({ key, from, to, label, role }: ChainArrow): ContractRowStep {
  return { key, from, to, label, isDashed: true, isStream: false, role, tags: [] };
}

function peerOf(reader: QueueCopy): ContractPeerCopy {
  const peer: ContractPeerCopy = { edgeId: reader.edgeId, contractId: reader.contractId };

  if (reader.index !== undefined) {
    peer.index = reader.index;
  }

  return peer;
}
