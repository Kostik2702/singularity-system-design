import type {
  ContractListRow,
  ContractRowStep,
  EdgeContractRecord,
  TrimmedTags,
} from '../../common/types/features/contracts/rows';
import type { SliceEdge } from '../../common/types/features/contracts/slice';
import type { ContractFormKey } from '../../common/types/model/contracts/contract';
import type {
  ContractFlow,
  ContractFlowTag,
} from '../../common/types/model/contracts/contract-form';
import type { ContractRead } from '../../common/types/model/contracts/contract-read';
import type { EdgeEndNames } from '../../common/types/features/contracts/contract-detail';
import type { ValueOf } from '../../common/types/shared/value-of';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { FLOW_STEP_KEY } from '../../common/constants/features/flow-step-key';
import { describeContract } from '../../model/contracts/forms';
import { duplicatesOf, hasOwnId, isDuplicateIdRead } from './records';

/** ux.md §2.1: больше 6 меток в одной стрелке - первые 6 и «+N». */
export const MAX_TAGS = 6;

/** Команды по `contractId` (удаление, дублирование, перемещение) находят запись строки: у повтора id (SSD-674) и у строки без id - нет, они нашли бы первую запись с тем же id. */
export function isAddressable(row: ContractListRow): boolean {
  return !row.duplicateId && hasOwnId(row.read);
}

/** Стрелки строки по `flow`: запрос и до двух стрелок исходов; без `switch` по формам (К-03). */
export function flowSteps(flow: ContractFlow | null): ContractRowStep[] {
  if (flow === null) {
    return [];
  }

  const at = (dir: ValueOf<typeof MESSAGE_DIRECTION>) =>
    dir === MESSAGE_DIRECTION.forward ? ([0, 1] as const) : ([1, 0] as const);
  const [rf, rt] = at(flow.request.dir);
  const steps: ContractRowStep[] = [
    {
      key: FLOW_STEP_KEY.request,
      from: rf,
      to: rt,
      label: flow.request.label,
      dashed: flow.request.dashed,
      stream: flow.request.stream,
      role: null,
      tags: [],
    },
  ];

  flow.arrows.forEach((arrow, i) => {
    const [from, to] = at(arrow.dir);

    steps.push({
      key: `outcome-${i}`,
      from,
      to,
      label: '',
      dashed: false,
      stream: arrow.stream,
      role: null,
      tags: arrow.tags,
    });
  });

  return steps;
}

/** Формы, у которых строка показывает «откуда → куда» текстом (S-09.1, S-09.2); у HTTP и gRPC стороны очевидны из схемы. */
const SIDES_FORMS: ReadonlySet<ContractFormKey> = new Set([EDGE_TYPE.async, EDGE_TYPE.websocket]);

/** Стороны запроса по направлению стрелки: «Orders → Payments»; `null` - у формы сторон нет, строка цепочки или имя узла пусто. */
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
  return read.known && SIDES_FORMS.has(read.contract.form);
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
    duplicateId: isDuplicateIdRead(read),
    duplicateMessage: duplicatesOf(edge).has(index),
    lanes: [edge.from, edge.to],
    steps: flowSteps(description.flow),
    role,
    peer: null,
  };
}
