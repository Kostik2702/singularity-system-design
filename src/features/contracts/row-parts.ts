import type {
  ContractListRow,
  ContractRowStep,
  EdgeContractRecord,
  TrimmedTags,
} from '@/common/types/features/contracts/rows';
import type { SliceEdge } from '@/common/types/features/contracts/slice';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import type { ContractFlow, ContractFlowTag } from '@/common/types/model/contracts/contract-form';
import type { ContractRead } from '@/common/types/model/contracts/contract-read';
import type { EdgeEndNames } from '@/common/types/features/contracts/contract-detail';
import type { ValueOf } from '@/common/types/shared/value-of';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { FLOW_STEP_KEY } from '@/common/constants/features/contracts/flow-step-key';
import { describeContract } from '@/model/contracts/forms';
import { duplicatesOf, hasOwnId, isDuplicateIdRead } from './records';

export const MAX_TAGS = 6;

/** Commands by `contractId` hit the first such record: a repeated or missing id gets none. */
export function isAddressable(row: ContractListRow): boolean {
  return !row.hasDuplicateId && hasOwnId(row.read);
}

/** Built from `flow` alone, so that the view needs no `switch` over contract forms. */
export function flowSteps(flow: ContractFlow | null): ContractRowStep[] {
  if (flow === null) {
    return [];
  }

  const at = (direction: ValueOf<typeof MESSAGE_DIRECTION>) =>
    direction === MESSAGE_DIRECTION.forward ? ([0, 1] as const) : ([1, 0] as const);
  const [requestFrom, requestTo] = at(flow.request.direction);
  const steps: ContractRowStep[] = [
    {
      key: FLOW_STEP_KEY.request,
      from: requestFrom,
      to: requestTo,
      label: flow.request.label,
      isDashed: flow.request.isDashed,
      isStream: flow.request.isStream,
      role: null,
      tags: [],
    },
  ];

  flow.arrows.forEach((arrow, i) => {
    const [from, to] = at(arrow.direction);

    steps.push({
      key: `outcome-${i}`,
      from,
      to,
      label: '',
      isDashed: false,
      isStream: arrow.isStream,
      role: null,
      tags: arrow.tags,
    });
  });

  return steps;
}

/** In HTTP and gRPC the arrows already show the sides; these forms need them written out. */
const SIDES_FORMS: ReadonlySet<ContractFormKey> = new Set([EDGE_TYPE.async, EDGE_TYPE.websocket]);

export function rowSides(row: ContractListRow): EdgeEndNames | null {
  const step = row.steps[0];

  if (!hasSidesForm(row.read) || step?.key !== FLOW_STEP_KEY.request) {
    return null;
  }

  const from = row.lanes[step.from]?.name ?? '';
  const to = row.lanes[step.to]?.name ?? '';

  return from === '' || to === '' ? null : { from, to };
}

function hasSidesForm(read: ContractRead): boolean {
  return read.isKnown && SIDES_FORMS.has(read.contract.form);
}

export function trimTags(tags: readonly ContractFlowTag[]): TrimmedTags {
  return tags.length > MAX_TAGS
    ? { shown: tags.slice(0, MAX_TAGS), hidden: tags.length - MAX_TAGS }
    : { shown: tags, hidden: 0 };
}

export function edgeRow(
  edge: SliceEdge,
  { read, index, key, contractId, role }: EdgeContractRecord,
): ContractListRow {
  const description = describeContract(read, edge.type);

  return {
    key,
    contractId,
    index,
    edgeId: edge.id,
    read,
    description,
    hasDuplicateId: isDuplicateIdRead(read),
    isDuplicateMessage: duplicatesOf(edge).has(index),
    lanes: [edge.from, edge.to],
    steps: flowSteps(description.flow),
    role,
    peer: null,
  };
}
