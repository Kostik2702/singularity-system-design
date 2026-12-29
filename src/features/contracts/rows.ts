import type {
  ContractListRow,
  ContractRowStep,
  ContractGroupKey,
  EdgeContractRecord,
  ContractListModel,
  ContractDetailModel,
  TrimmedTags,
  UnreadContractRecord,
} from '../../common/types/features/contracts/rows';
import type {
  ContractsSlice,
  EdgeEndInfo,
  SliceEdge,
} from '../../common/types/features/contracts/slice';
import type { ChainItem } from '../../common/types/model/contracts/chain';
import type { ContractFormKey } from '../../common/types/model/contracts/contract';
import type {
  ContractFlow,
  ContractFlowTag,
} from '../../common/types/model/contracts/contract-form';
import type { ContractRead } from '../../common/types/model/contracts/contract-read';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { QueueRole } from '../../common/types/model/contracts/queue';
import type { EdgeEndNames } from '../../common/types/features/contracts/contract-detail';
import { CONTRACT_READ_ERROR } from '../../common/constants/model/contract-read-error';
import type { ValueOf } from '../../common/types/shared/value-of';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { QUEUE_ROLE } from '../../common/constants/model/queue-role';
import { QUEUE_GROUP } from '../../common/constants/features/queue-group';
import { CONTRACT_LIST_KIND } from '../../common/constants/features/contract-list-kind';
import { NODE_TYPE } from '../../common/constants/model/node-type';
import {
  chainMessages,
  duplicateMessageIds,
  emptyContractsFile,
  queueRole,
} from '../../model/contracts';
import { CONTRACT_FORMS, describeContract, readEdgeContracts } from '../../model/contracts/forms';

/** ux.md §2.1: больше 6 меток в одной стрелке - первые 6 и «+N». */
export const MAX_TAGS = 6;

const readCache = new WeakMap<readonly unknown[], readonly ContractRead[]>();

/** Чтение записей связи; записи неизменяемы, поэтому результат живёт, пока жив сам массив. */
export function readEdge(edge: SliceEdge): readonly ContractRead[] {
  const records = edge.contracts;

  if (records === null) {
    return [];
  }

  let reads = readCache.get(records);

  if (reads === undefined) {
    reads = readEdgeContracts(
      { ...emptyContractsFile(''), edges: { [edge.id]: records } },
      edge.id,
    );
    readCache.set(records, reads);
  }

  return reads;
}

export function contractIdOf(read: ContractRead, index: number): string {
  const raw = read.known ? read.contract : read.raw;
  const id = typeof raw === 'object' && raw !== null ? (raw as UnreadContractRecord).id : undefined;

  return typeof id === 'string' && id !== '' ? id : `#${index}`;
}

/** У контракта есть собственный id в файле: по нему команды дублирования и удаления находят запись (SSD-649; null и не-объект - нет). */
export function hasOwnId(read: ContractRead): boolean {
  const raw = read.known ? read.contract : read.raw;
  const id = typeof raw === 'object' && raw !== null ? (raw as UnreadContractRecord).id : undefined;

  return typeof id === 'string' && id !== '';
}

/** Команды по `contractId` (удаление, дублирование, перемещение) находят запись строки: у повтора id (SSD-674) и у строки без id - нет, они нашли бы первую запись с тем же id. */
export function isAddressable(row: ContractListRow): boolean {
  return !row.duplicateId && hasOwnId(row.read);
}

/** Чтение - повтор id: вторая и далее запись связи с тем же id (`duplicate_id`, SSD-674). */
export function isDuplicateIdRead(read: ContractRead): boolean {
  return !read.known && read.reason === CONTRACT_READ_ERROR.duplicateId;
}

/**
 * Ключ строки списка одной связи. У строки с id - `связь/id`; у строки без id (id контракта для неё только синтетический
 * `#N`, который может совпасть с настоящим id другой строки) - `связь#индекс`: в позиции после id связи там «#», а у
 * строки с id всегда «/», поэтому два ключа одной связи не совпадут при любых id. Строки без id бывают только в списке
 * одной связи (цепочка строится из сообщений с id), так что сравнение ключей разных связей не нужно.
 * Повтор id (SSD-668): второе и последующие вхождения того же id (`duplicate_id`) тоже идут по индексу, иначе у них тот же
 * `связь/id`, что у первого; первое вхождение сохраняет `связь/id`, и переходы по `связь/id` открывают именно его.
 */
export function rowKeyOf(edgeId: string, read: ContractRead, index: number): string {
  const repeated = !read.known && read.reason === CONTRACT_READ_ERROR.duplicateId;

  return hasOwnId(read) && !repeated
    ? `${edgeId}/${contractIdOf(read, index)}`
    : `${edgeId}#${index}`;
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
      key: 'request',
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

  if (!row.read.known || !SIDES_FORMS.has(row.read.contract.form) || step?.key !== 'request') {
    return null;
  }

  const from = row.lanes[step.from]?.name ?? '';
  const to = row.lanes[step.to]?.name ?? '';

  return from === '' || to === '' ? null : { from, to };
}

export function trimTags(tags: readonly ContractFlowTag[]): TrimmedTags {
  return tags.length > MAX_TAGS
    ? { shown: tags.slice(0, MAX_TAGS), hidden: tags.length - MAX_TAGS }
    : { shown: tags, hidden: 0 };
}

/** Места повторяющихся сообщений связи (FR-61); записи неизменяемы - результат живёт с массивом. */
const duplicateCache = new WeakMap<readonly unknown[], ReadonlySet<number>>();

function duplicatesOf(edge: SliceEdge): ReadonlySet<number> {
  const records = edge.contracts;

  if (records === null) {
    return new Set();
  }

  let places = duplicateCache.get(records);

  if (places === undefined) {
    places = duplicateMessageIds(
      { ...emptyContractsFile(''), edges: { [edge.id]: records } },
      edge.id,
    );
    duplicateCache.set(records, places);
  }

  return places;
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
    duplicateId: !read.known && read.reason === CONTRACT_READ_ERROR.duplicateId,
    duplicateMessage: duplicatesOf(edge).has(index),
    lanes: [edge.from, edge.to],
    steps: flowSteps(description.flow),
    role,
    peer: null,
  };
}

/** Сообщение цепочки: три дорожки и две пунктирные стрелки через очередь, подпись и роль «публикует» на первой, «читает» на второй. */
function chainRow(
  slice: ContractsSlice,
  item: ChainItem,
  lanes: readonly EdgeEndInfo[],
): ContractListRow | null {
  const [first, second] = slice.edges;
  const pubEdge = slice.edges.find((e) => e.id === item.publisher.edgeId);

  if (first === undefined || second === undefined || pubEdge === undefined) {
    return null;
  }

  const reads = readEdge(pubEdge);
  // Копия с `index` - повтор id: её запись называет только место.
  const index =
    item.publisher.index ??
    reads.findIndex((r, i) => hasOwnId(r) && contractIdOf(r, i) === item.publisher.contractId);
  const read = reads[index];

  if (read === undefined) {
    return null;
  }

  let description = describeContract(read, pubEdge.type);
  let label = description.flow?.request.label ?? description.signature;

  // Повтор id не читается по форме: имя и канал строки - у самого сообщения (SSD-820, G-5).
  if (isDuplicateIdRead(read)) {
    label = CONTRACT_FORMS.async.signature({
      ...item.key,
      id: item.publisher.contractId,
      form: EDGE_TYPE.async,
      direction: MESSAGE_DIRECTION.forward,
    });
    description = { ...description, title: description.title ?? label };
  }

  const onFirst = pubEdge.id === first.id;
  const [a, b, c] = onFirst ? ([0, 1, 2] as const) : ([2, 1, 0] as const);
  const step = (
    key: string,
    from: number,
    to: number,
    text: string,
    role: QueueRole,
  ): ContractRowStep => ({
    key,
    from,
    to,
    label: text,
    dashed: true,
    stream: false,
    role,
    tags: [],
  });

  return {
    key: rowKeyOf(pubEdge.id, read, index),
    contractId: item.publisher.contractId,
    index,
    edgeId: pubEdge.id,
    read,
    description,
    duplicateId: !read.known && read.reason === CONTRACT_READ_ERROR.duplicateId,
    duplicateMessage: duplicatesOf(pubEdge).has(index),
    lanes,
    steps: [
      step('publish', a, b, label, QUEUE_ROLE.publishes),
      step('read', b, c, '', QUEUE_ROLE.reads),
    ],
    role: QUEUE_ROLE.publishes,
    peer: {
      edgeId: item.reader.edgeId,
      contractId: item.reader.contractId,
      ...(item.reader.index === undefined ? {} : { index: item.reader.index }),
    },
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
      ?.flatMap((g) => g.copies)
      .find((c) => c.edgeId === first.id && c.contractId === contractId && c.index === place);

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

  if (first === undefined || slice.edges.some((e) => e.contracts === null)) {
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
      edges: Object.fromEntries(slice.edges.map((e) => [e.id, e.contracts ?? []])),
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
  const rows = entries.map((e) => edgeRow(first, e.read, e.index, e.role));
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
    rows: rows.filter((r) => (r.role ?? 'other') === key),
  })).filter((g) => g.rows.length > 0);

  return {
    kind: CONTRACT_LIST_KIND.queue,
    lanes,
    groups,
    rows: groups.flatMap((g) => g.rows),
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

  if (first === undefined || slice.edges.some((e) => e.contracts === null)) {
    return null;
  }

  if (slice.selection.kind === CONTRACT_LIST_KIND.chain) {
    const model = buildListModel(slice);

    if (model === null) {
      return null;
    }

    return {
      kind: model.kind,
      keys: model.rows.map((r) => r.key),
      row: model.rows.find((r) => r.key === rowKey),
    };
  }

  const entries = edgeEntries(slice, first);
  const keyOf = (e: EdgeContractRecord) => e.key;
  const shown =
    first.queueEnd === null
      ? entries
      : GROUPS.flatMap((key) => entries.filter((e) => (e.role ?? 'other') === key));
  const hit = entries.find((e) => keyOf(e) === rowKey);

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
    .map((g) => ({ ...g, rows: g.rows.filter(keep) }))
    .filter((g) => g.rows.length > 0);

  return { ...model, groups, rows: groups.flatMap((g) => g.rows) };
}
