import {
  chainMessages,
  duplicateMessageIds,
  emptyContractsFile,
  queueRole,
  type ChainItem,
  type ContractsFile,
  type QueueRole,
} from '../../model/contracts';
import type { ContractFormKey } from '../../model';
import {
  CONTRACT_FORMS,
  describeContract,
  readEdgeContracts,
  type ContractDescription,
  type ContractFlow,
  type ContractRead,
  type FlowTag,
} from '../../model/contracts/forms';
import type { ContractsSlice, EndInfo, SliceEdge } from './slice';

/** ux.md §2.1: больше 6 меток в одной стрелке - первые 6 и «+N». */
export const MAX_TAGS = 6;

export interface RowStep {
  key: string;
  /** Индексы дорожек строки. */
  from: number;
  to: number;
  /** Подпись над стрелкой (запрос); у стрелки исходов пусто. */
  label: string;
  dashed: boolean;
  stream: boolean;
  /** Роль очереди на стрелке цепочки: к подписи добавляется «публикует» / «читает». */
  role: QueueRole | null;
  tags: readonly FlowTag[];
}

export interface ListRow {
  /** Уникален в списке (в цепочке - по связи и контракту публикатора). */
  key: string;
  contractId: string;
  /** Позиция записи в массиве контрактов связи (у цепочки - публикатора). */
  index: number;
  edgeId: string;
  read: ContractRead;
  description: ContractDescription;
  duplicateId: boolean;
  /** FR-61: у связи есть другое сообщение с тем же именем, каналом и направлением. */
  duplicateMessage: boolean;
  /** Имена дорожек строки: две стороны или участник - очередь - участник. */
  lanes: readonly EndInfo[];
  steps: readonly RowStep[];
  /** Для сообщения очереди: роль на этой связи. */
  role: QueueRole | null;
  /** Цепочка: копия-читатель на другой связи (переход «Открыть на связи», FR-79). `index` - только у повтора id. */
  peer: { edgeId: string; contractId: string; index?: number } | null;
}

export type GroupKey = 'all' | 'publishes' | 'reads' | 'other';

export interface ListGroup {
  key: GroupKey;
  rows: readonly ListRow[];
}

export interface ListModel {
  kind: 'edge' | 'queue' | 'chain';
  lanes: readonly EndInfo[];
  groups: readonly ListGroup[];
  /** Строки в порядке показа. */
  rows: readonly ListRow[];
  /** Для цепочки: сообщения с тем же ключом и разным содержимым (FR-81). */
  conflicts: number;
}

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
  const id = typeof raw === 'object' && raw !== null ? (raw as { id?: unknown }).id : undefined;

  return typeof id === 'string' && id !== '' ? id : `#${index}`;
}

/** У контракта есть собственный id в файле: по нему команды дублирования и удаления находят запись (SSD-649; null и не-объект - нет). */
export function hasOwnId(read: ContractRead): boolean {
  const raw = read.known ? read.contract : read.raw;
  const id = typeof raw === 'object' && raw !== null ? (raw as { id?: unknown }).id : undefined;

  return typeof id === 'string' && id !== '';
}

/** Команды по `contractId` (удаление, дублирование, перемещение) находят запись строки: у повтора id (SSD-674) и у строки без id - нет, они нашли бы первую запись с тем же id. */
export function isAddressable(row: ListRow): boolean {
  return !row.duplicateId && hasOwnId(row.read);
}

/** Чтение - повтор id: вторая и далее запись связи с тем же id (`duplicate_id`, SSD-674). */
export function isDuplicateIdRead(read: ContractRead): boolean {
  return !read.known && read.reason === 'duplicate_id';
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
  const repeated = !read.known && read.reason === 'duplicate_id';

  return hasOwnId(read) && !repeated
    ? `${edgeId}/${contractIdOf(read, index)}`
    : `${edgeId}#${index}`;
}

/** Стрелки строки по `flow`: запрос и до двух стрелок исходов; без `switch` по формам (К-03). */
export function flowSteps(flow: ContractFlow | null): RowStep[] {
  if (flow === null) {
    return [];
  }

  const at = (dir: 'forward' | 'backward') =>
    dir === 'forward' ? ([0, 1] as const) : ([1, 0] as const);
  const [rf, rt] = at(flow.request.dir);
  const steps: RowStep[] = [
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
const SIDES_FORMS: ReadonlySet<ContractFormKey> = new Set(['async', 'websocket']);

/** Стороны запроса по направлению стрелки: «Orders → Payments»; `null` - у формы сторон нет, строка цепочки или имя узла пусто. */
export function rowSides(row: ListRow): { from: string; to: string } | null {
  const step = row.steps[0];

  if (!row.read.known || !SIDES_FORMS.has(row.read.contract.form) || step?.key !== 'request') {
    return null;
  }

  const from = row.lanes[step.from]?.name ?? '';
  const to = row.lanes[step.to]?.name ?? '';

  return from === '' || to === '' ? null : { from, to };
}

export function trimTags(tags: readonly FlowTag[]): { shown: readonly FlowTag[]; hidden: number } {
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
): ListRow {
  const description = describeContract(read, edge.type);
  const contractId = contractIdOf(read, index);

  return {
    key: rowKeyOf(edge.id, read, index),
    contractId,
    index,
    edgeId: edge.id,
    read,
    description,
    duplicateId: !read.known && read.reason === 'duplicate_id',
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
  lanes: readonly EndInfo[],
): ListRow | null {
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
      form: 'async',
      direction: 'forward',
    });
    description = { ...description, title: description.title ?? label };
  }

  const onFirst = pubEdge.id === first.id;
  const [a, b, c] = onFirst ? ([0, 1, 2] as const) : ([2, 1, 0] as const);
  const step = (key: string, from: number, to: number, text: string, role: QueueRole): RowStep => ({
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
    duplicateId: !read.known && read.reason === 'duplicate_id',
    duplicateMessage: duplicatesOf(pubEdge).has(index),
    lanes,
    steps: [step('publish', a, b, label, 'publishes'), step('read', b, c, '', 'reads')],
    role: 'publishes',
    peer: {
      edgeId: item.reader.edgeId,
      contractId: item.reader.contractId,
      ...(item.reader.index === undefined ? {} : { index: item.reader.index }),
    },
  };
}

/** Участник цепочки - конец связи, который не очередь. */
export function participantOf(edge: SliceEdge, queueId: string): EndInfo {
  return edge.from.id === queueId ? edge.to : edge.from;
}

const GROUPS: readonly GroupKey[] = ['publishes', 'reads', 'other'];

interface EdgeEntry {
  read: ContractRead;
  index: number;
  key: string;
  contractId: string;
  role: QueueRole | null;
}

/** Записи связи с ролью очереди, без описаний: чтение берётся из кэша записей, так что обход всей связи дёшев. */
function edgeEntries(slice: ContractsSlice, first: SliceEdge): EdgeEntry[] {
  // `place` - только у повтора id, как `index` копии: его id называет более раннюю запись.
  const roleOf = (contractId: string, place: number | undefined): QueueRole | null => {
    const copy = slice.queue?.groups
      ?.flatMap((g) => g.copies)
      .find((c) => c.edgeId === first.id && c.contractId === contractId && c.index === place);

    return copy?.role ?? null;
  };

  // Связь с очередью говорит роль направлением записи, остальные - копией записи в срезе очереди.
  const entryRole = (read: ContractRead, contractId: string, index: number): QueueRole | null => {
    if (first.queueEnd !== null && read.known && read.contract.form === 'async') {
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
export function buildListModel(slice: ContractsSlice): ListModel | null {
  const first = slice.edges[0];

  if (first === undefined || slice.edges.some((e) => e.contracts === null)) {
    return null;
  }

  if (slice.selection.kind === 'chain') {
    const second = slice.edges[1];

    if (second === undefined || slice.queue === null) {
      return null;
    }

    const queueEnd: EndInfo = {
      id: slice.queue.id,
      name: slice.queue.name,
      type: 'queue',
    };
    const lanes = [participantOf(first, queueEnd.id), queueEnd, participantOf(second, queueEnd.id)];
    const doc: ContractsFile = {
      ...emptyContractsFile(''),
      edges: Object.fromEntries(slice.edges.map((e) => [e.id, e.contracts ?? []])),
    };
    const { items, conflicts } = chainMessages(slice.graph, doc, slice.selection);
    const rows = items.flatMap((item) => chainRow(slice, item, lanes) ?? []);

    return { kind: 'chain', lanes, groups: [{ key: 'all', rows }], rows, conflicts };
  }

  const entries = edgeEntries(slice, first);
  const rows = entries.map((e) => edgeRow(first, e.read, e.index, e.role));
  const lanes = [first.from, first.to];

  if (first.queueEnd === null) {
    return { kind: 'edge', lanes, groups: [{ key: 'all', rows }], rows, conflicts: 0 };
  }

  const groups = GROUPS.map((key) => ({
    key,
    rows: rows.filter((r) => (r.role ?? 'other') === key),
  })).filter((g) => g.rows.length > 0);

  return { kind: 'queue', lanes, groups, rows: groups.flatMap((g) => g.rows), conflicts: 0 };
}

export interface DetailModel {
  kind: ListModel['kind'];
  /** Ключи всех строк выборки в порядке показа: положение открытой строки и соседи. */
  keys: readonly string[];
  /** Открытая строка; `undefined`, если её уже нет. */
  row: ListRow | undefined;
}

/**
 * Модель детали: одна строка и порядок ключей. Список из описаний всех записей на детали не строится - на каждое
 * нажатие в большом контракте это стоило бы описания сотен соседей (NFR-06). Цепочка только читается и список строит.
 */
export function buildDetailModel(slice: ContractsSlice, rowKey: string): DetailModel | null {
  const first = slice.edges[0];

  if (first === undefined || slice.edges.some((e) => e.contracts === null)) {
    return null;
  }

  if (slice.selection.kind === 'chain') {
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
  const keyOf = (e: EdgeEntry) => e.key;
  const shown =
    first.queueEnd === null
      ? entries
      : GROUPS.flatMap((key) => entries.filter((e) => (e.role ?? 'other') === key));
  const hit = entries.find((e) => keyOf(e) === rowKey);

  return {
    kind: first.queueEnd === null ? 'edge' : 'queue',
    keys: shown.map(keyOf),
    row: hit === undefined ? undefined : edgeRow(first, hit.read, hit.index, hit.role),
  };
}

/** FR-129: строки, в заголовке или подписи которых есть текст (без учёта регистра); порядок и группы прежние. */
export function filterModel(model: ListModel, text: string, untitled: string): ListModel {
  const needle = text.trim().toLowerCase();
  const keep = (row: ListRow): boolean => {
    const signature = row.description.flow?.request.label ?? row.description.signature;

    return `${row.description.title ?? untitled}\n${signature}`.toLowerCase().includes(needle);
  };

  const groups = model.groups
    .map((g) => ({ ...g, rows: g.rows.filter(keep) }))
    .filter((g) => g.rows.length > 0);

  return { ...model, groups, rows: groups.flatMap((g) => g.rows) };
}
