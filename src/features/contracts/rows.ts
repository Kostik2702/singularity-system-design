import type {
  ContractListRow,
  ContractRowStep,
  ContractGroupKey,
  EdgeContractRecord,
  ContractListModel,
  ContractDetailModel,
  TrimmedTags,
} from '../../common/types/features/contracts/rows';
import type {
  ContractsSlice,
  EdgeEndInfo,
  SliceEdge,
} from '../../common/types/features/contracts/slice';
import type { ContractFormKey } from '../../common/types/model/contracts/contract';
import type {
  ContractFlow,
  ContractFlowTag,
} from '../../common/types/model/contracts/contract-form';
import type { ContractRead } from '../../common/types/model/contracts/contract-read';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { QueueRole } from '../../common/types/model/contracts/queue';
import type { EdgeEndNames } from '../../common/types/features/contracts/contract-detail';
import type { ValueOf } from '../../common/types/shared/value-of';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { QUEUE_ROLE } from '../../common/constants/model/queue-role';
import { QUEUE_GROUP } from '../../common/constants/features/queue-group';
import { NODE_TYPE } from '../../common/constants/model/node-type';
import { CONTRACT_LIST_KIND } from '../../common/constants/features/contract-list-kind';
import { FLOW_STEP_KEY } from '../../common/constants/features/flow-step-key';
import { chainMessages, emptyContractsFile, queueRole } from '../../model/contracts';
import { describeContract } from '../../model/contracts/forms';
import { chainRow } from './chain-rows';
import {
  contractIdOf,
  duplicatesOf,
  hasOwnId,
  isDuplicateIdRead,
  readEdge,
  rowKeyOf,
} from './records';

/** ux.md §2.1: больше 6 меток в одной стрелке - первые 6 и «+N». */
export const MAX_TAGS = 6;

export { contractIdOf, hasOwnId, isDuplicateIdRead, readEdge, rowKeyOf };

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

function edgeRow(
  edge: SliceEdge,
  read: ContractRead,
  index: number,
  role: QueueRole | null,
): ContractListRow {
  const description = describeContract(read, edge.type);
  const contractId = contractIdOf(read, index);

  return {
    key: rowKeyOf(edge.id, read, index),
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

/** Участник цепочки - конец связи, который не очередь. */
export function participantOf(edge: SliceEdge, queueId: string): EdgeEndInfo {
  return edge.from.id === queueId ? edge.to : edge.from;
}

const GROUPS: readonly ContractGroupKey[] = [
  QUEUE_ROLE.publishes,
  QUEUE_ROLE.reads,
  QUEUE_GROUP.other,
];

/** Записи связи с ролью очереди, без описаний: чтение берётся из кэша записей, так что обход всей связи дёшев. */
function edgeEntries(slice: ContractsSlice, first: SliceEdge): EdgeContractRecord[] {
  // `place` - только у повтора id, как `index` копии: его id называет более раннюю запись.
  const roleOf = (contractId: string, place: number | undefined): QueueRole | null => {
    const copy = slice.queue?.groups
      ?.flatMap((group) => group.copies)
      .find(
        (copy) =>
          copy.edgeId === first.id && copy.contractId === contractId && copy.index === place,
      );

    return copy?.role ?? null;
  };

  // Связь с очередью говорит роль направлением записи, остальные - копией записи в срезе очереди.
  const entryRole = (read: ContractRead, contractId: string, index: number): QueueRole | null => {
    if (first.queueEnd !== null && read.known && read.contract.form === EDGE_TYPE.async) {
      return queueRole(read.contract.direction, first.queueEnd);
    }

    if (!hasOwnId(read)) {
      return null;
    }

    return roleOf(contractId, isDuplicateIdRead(read) ? index : undefined);
  };

  return readEdge(first).map((read, index) => {
    const contractId = contractIdOf(read, index);
    const role = entryRole(read, contractId, index);

    return { read, index, key: rowKeyOf(first.id, read, index), contractId, role };
  });
}

/** Строки выборки в порядке показа; `null`, пока контракты не в памяти или связи схемы уже нет. */
export function buildListModel(slice: ContractsSlice): ContractListModel | null {
  const first = slice.edges[0];

  if (first === undefined || slice.edges.some((edge) => edge.contracts === null)) {
    return null;
  }

  if (slice.selection.kind === CONTRACT_LIST_KIND.chain) {
    const second = slice.edges[1];

    if (second === undefined || slice.queue === null) {
      return null;
    }

    const queueEnd: EdgeEndInfo = {
      id: slice.queue.id,
      name: slice.queue.name,
      type: NODE_TYPE.queue,
    };
    const lanes = [participantOf(first, queueEnd.id), queueEnd, participantOf(second, queueEnd.id)];
    const doc: ContractsFile = {
      ...emptyContractsFile(''),
      edges: Object.fromEntries(slice.edges.map((edge) => [edge.id, edge.contracts ?? []])),
    };
    const { items, conflicts } = chainMessages(slice.graph, doc, slice.selection);
    const rows = items.flatMap((item) => chainRow(slice, item, lanes) ?? []);

    return {
      kind: CONTRACT_LIST_KIND.chain,
      lanes,
      groups: [{ key: QUEUE_GROUP.all, rows }],
      rows,
      conflicts,
    };
  }

  const entries = edgeEntries(slice, first);
  const rows = entries.map((entry) => edgeRow(first, entry.read, entry.index, entry.role));
  const lanes = [first.from, first.to];

  if (first.queueEnd === null) {
    return {
      kind: CONTRACT_LIST_KIND.edge,
      lanes,
      groups: [{ key: QUEUE_GROUP.all, rows }],
      rows,
      conflicts: 0,
    };
  }

  const groups = GROUPS.map((key) => ({
    key,
    rows: rows.filter((row) => (row.role ?? QUEUE_GROUP.other) === key),
  })).filter((group) => group.rows.length > 0);

  return {
    kind: CONTRACT_LIST_KIND.queue,
    lanes,
    groups,
    rows: groups.flatMap((group) => group.rows),
    conflicts: 0,
  };
}

/**
 * Модель детали: одна строка и порядок ключей. Список из описаний всех записей на детали не строится - на каждое
 * нажатие в большом контракте это стоило бы описания сотен соседей (NFR-06). Цепочка только читается и список строит.
 */
export function buildDetailModel(
  slice: ContractsSlice,
  rowKey: string,
): ContractDetailModel | null {
  const first = slice.edges[0];

  if (first === undefined || slice.edges.some((edge) => edge.contracts === null)) {
    return null;
  }

  if (slice.selection.kind === CONTRACT_LIST_KIND.chain) {
    const model = buildListModel(slice);

    if (model === null) {
      return null;
    }

    return {
      kind: model.kind,
      keys: model.rows.map((row) => row.key),
      row: model.rows.find((row) => row.key === rowKey),
    };
  }

  const entries = edgeEntries(slice, first);
  const keyOf = (entry: EdgeContractRecord) => entry.key;
  const shown =
    first.queueEnd === null
      ? entries
      : GROUPS.flatMap((key) =>
          entries.filter((entry) => (entry.role ?? QUEUE_GROUP.other) === key),
        );
  const hit = entries.find((entry) => keyOf(entry) === rowKey);

  return {
    kind: first.queueEnd === null ? CONTRACT_LIST_KIND.edge : CONTRACT_LIST_KIND.queue,
    keys: shown.map(keyOf),
    row: hit === undefined ? undefined : edgeRow(first, hit.read, hit.index, hit.role),
  };
}

/** FR-129: строки, в заголовке или подписи которых есть текст (без учёта регистра); порядок и группы прежние. */
export function filterModel(
  model: ContractListModel,
  text: string,
  untitled: string,
): ContractListModel {
  const needle = text.trim().toLowerCase();
  const keep = (row: ContractListRow): boolean => {
    const signature = row.description.flow?.request.label ?? row.description.signature;

    return `${row.description.title ?? untitled}\n${signature}`.toLowerCase().includes(needle);
  };

  const groups = model.groups
    .map((group) => ({ ...group, rows: group.rows.filter(keep) }))
    .filter((group) => group.rows.length > 0);

  return { ...model, groups, rows: groups.flatMap((group) => group.rows) };
}
