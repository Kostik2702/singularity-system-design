import { current, isDraft, type Draft } from 'immer';
import type { EdgeContractRef } from '../../common/types/model/contracts/contract';
import type {
  ContractPath,
  ContractPartAddress,
} from '../../common/types/model/contracts/contract-path';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type {
  ParentLink,
  ContractsDraft,
  FoundPart,
  PathWalk,
  PartListTarget,
  PartListTargets,
  AddContractArgs,
  SetContractValueArgs,
  DuplicateContractArgs,
  MoveContractArgs,
  ContractPartListArgs,
  AddContractPartArgs,
  RemoveContractPartArgs,
  MoveContractPartArgs,
  JoinQueueMessageArgs,
  AttachQueueMessageArgs,
  ReverseEdgeContractsArgs,
} from '../../common/types/model/contracts/operations';
import type { QueueCopy } from '../../common/types/model/contracts/queue';
import type { SchemaGraph } from '../../common/types/model/contracts/selection';
import type { SchemaEdge } from '../../common/types/model/schema/schema';
import type { RawRecord } from '../../common/types/shared/raw-record';
import { RESERVED_ID } from '../../common/constants/model/reserved-id';
import { MODEL_OP_ERROR } from '../../common/constants/model/model-op-error';
import { REQUIREMENT } from '../../common/constants/model/requirement';
import { EDGE_END } from '../../common/constants/model/edge-end';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { isReservedId } from '../ids';
import { ModelError } from '../ops/errors';
import {
  directionFor,
  isNamed,
  isOwnKey,
  isRecord,
  memberOf,
  queueEndOf,
  queueGroupOf,
  queueMembers,
  sameContent,
  sharedContent,
} from './queue';
import { CONTRACT_FORM_KEYS } from './keys';
import { requirementOf } from './required';

// Every operation is an Immer recipe body over the draft of the contracts document: `produce(doc, (d) => op(d, graph, args))`.
// The schema (`graph`) is read only. All checks run before the first write, so a ModelError leaves the draft
// untouched. A plain object works too (the tests of rejections use it). Ids come from the caller.
//
// A message of a queue exists as copies (3.1): a change of its shared content, of its name or of its channel is
// written to every copy of the group found BEFORE the change (Р-03), inside the same recipe. The copies of a group
// are equal in data, but the ids of their parts may differ (SSD-526): a part is found in the copy that is edited, by
// its id or, for a repeat of an id (part-step.ts), by its place, and the other copies get the change at the same
// position of the list.

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  RESERVED_ID.proto,
  RESERVED_ID.constructor,
  RESERVED_ID.prototype,
]);

const plain = <T>(value: T): T => (isDraft(value) ? (current(value as Draft<T>) as T) : value);

const clone = <T>(value: T): T =>
  typeof value === 'object' && value !== null ? structuredClone(plain(value)) : value;

const write = (link: ParentLink, value: unknown): void => {
  (link.container as Record<string | number, unknown>)[link.key] = value;
};

function assertEdge(graph: SchemaGraph, edgeId: string): SchemaEdge {
  const edge = graph.edges.find((e) => e.id === edgeId);

  if (edge === undefined) {
    throw new ModelError(MODEL_OP_ERROR.notFound, `Edge "${edgeId}" not found`);
  }

  if (isReservedId(edgeId)) {
    throw new ModelError(MODEL_OP_ERROR.invalidId, `Id "${edgeId}" is not allowed`);
  }

  return edge;
}

const listOf = (doc: ContractsDraft, edgeId: string): unknown[] | undefined =>
  Object.hasOwn(doc.edges, edgeId) ? (doc.edges[edgeId] as unknown[]) : undefined;

function findContract(doc: ContractsDraft, edgeId: string, contractId: string): FoundPart {
  const list = listOf(doc, edgeId);
  const index = list?.findIndex((c) => isRecord(c) && c['id'] === contractId) ?? -1;

  if (list === undefined || index < 0) {
    throw new ModelError(
      MODEL_OP_ERROR.contractNotFound,
      `Contract "${contractId}" not found on edge "${edgeId}"`,
    );
  }

  return { list, index, raw: list[index] as RawRecord, link: { container: list, key: index } };
}

function assertNewId(taken: readonly unknown[], id: unknown, what: string): void {
  if (typeof id !== 'string' || id === '' || isReservedId(id)) {
    throw new ModelError(MODEL_OP_ERROR.invalidId, `Id of the ${what} is not allowed`);
  }

  if (taken.some((c) => isRecord(c) && c['id'] === id)) {
    throw new ModelError(MODEL_OP_ERROR.duplicateId, `Id "${id}" is already taken`);
  }
}

function assertIndex(to: unknown, length: number): asserts to is number {
  if (typeof to !== 'number' || !Number.isInteger(to) || to < 0 || to >= length) {
    throw new ModelError(
      MODEL_OP_ERROR.invalidPosition,
      `Position ${String(to)} is outside 0…${length - 1}`,
    );
  }
}

const invalidPath = (why: string): ModelError => new ModelError(MODEL_OP_ERROR.invalidPath, why);

/**
 * Follows `steps` from a contract. A key that does not exist yet ends the walk with the keys to create (all
 * the steps after it must be keys too). Anything that cannot be followed is `invalid_path`; a part id that is
 * not there is `part_not_found`.
 */
function walk(root: RawRecord, rootLink: ParentLink, steps: ContractPath): PathWalk {
  let node: unknown = root;
  let link = rootLink;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;

    if (typeof step === 'string') {
      if (!isRecord(node)) {
        throw invalidPath(`"${step}" is not a key of a list or a text`);
      }

      if (FORBIDDEN_KEYS.has(step)) {
        throw invalidPath(`The key "${step}" is not allowed`);
      }

      if (!Object.hasOwn(node, step)) {
        const rest = steps.slice(i + 1);

        for (const r of rest) {
          if (typeof r !== 'string' || FORBIDDEN_KEYS.has(r)) {
            throw typeof r === 'object'
              ? new ModelError(MODEL_OP_ERROR.partNotFound, `Part "${r.id}" is not there`)
              : invalidPath('A missing block has no items to step into');
          }
        }

        return { found: false, holder: node, creates: [step, ...(rest as string[])] };
      }

      link = { container: node, key: step };
      node = node[step];
    } else if (typeof step === 'number') {
      if (!Array.isArray(node) || !Number.isInteger(step) || step < 0 || step >= node.length) {
        throw invalidPath(`Index ${step} is not an item of the list`);
      }

      link = { container: node, key: step };
      node = node[step];
    } else {
      if (!Array.isArray(node)) {
        throw invalidPath('A part id is looked up in a list');
      }

      const at = node.findIndex((p) => isRecord(p) && p['id'] === step.id);

      if (at < 0) {
        throw new ModelError(MODEL_OP_ERROR.partNotFound, `Part "${step.id}" is not there`);
      }

      link = { container: node, key: at };
      node = node[at];
    }
  }

  return { found: true, node, link };
}

const partIndex = (list: readonly unknown[], partId: string): number =>
  list.findIndex((p) => isRecord(p) && p['id'] === partId);

/**
 * The path with every part id turned into the index of the part in `own`, the copy that is edited. The copies of
 * a group have equal lists apart from the ids, so the indexes lead to the same part in each of them. Errors are
 * the ones of `walk`: an id that is not there is `part_not_found`, an id step outside a list is `invalid_path`.
 */
function indexPath(own: FoundPart, path: ContractPath): (string | number)[] {
  const out: (string | number)[] = [];

  for (const step of path) {
    if (typeof step === 'object') {
      const w = walk(own.raw, own.link, out);

      if (!w.found) {
        throw new ModelError(MODEL_OP_ERROR.partNotFound, `Part "${step.id}" is not there`);
      }

      if (!Array.isArray(w.node)) {
        throw invalidPath('A part id is looked up in a list');
      }

      const at = partIndex(w.node, step.id);

      if (at < 0) {
        throw new ModelError(MODEL_OP_ERROR.partNotFound, `Part "${step.id}" is not there`);
      }

      out.push(at);
    } else {
      out.push(step);
    }
  }

  return out;
}

/** The record of a copy of a group: a repeat of an id is found by its place, any other record by the id. */
function findCopy(doc: ContractsDraft, copy: QueueCopy): FoundPart {
  if (copy.index === undefined) {
    return findContract(doc, copy.edgeId, copy.contractId);
  }

  const list = listOf(doc, copy.edgeId)!;
  const index = copy.index;

  return { list, index, raw: list[index] as RawRecord, link: { container: list, key: index } };
}

/** Roots to write to: the contract itself, or every copy of its group when the key is shared content (Р-03). */
function affectedRoots(
  doc: ContractsDraft,
  graph: SchemaGraph,
  edgeId: string,
  contractId: string,
  topKey: string,
): FoundPart[] {
  const own = findContract(doc, edgeId, contractId);
  const shared = !isOwnKey(topKey) || topKey === 'name' || topKey === 'channel';

  if (!shared) {
    return [own];
  }

  const group = queueGroupOf(graph, plain(doc) as ContractsFile, edgeId, contractId);

  if (group === null || group.copies.length < 2) {
    return [own];
  }

  return group.copies.map((c) => findCopy(doc, c));
}

function assertRootPath(path: ContractPath): string {
  const first = path[0];

  if (typeof first !== 'string') {
    throw invalidPath('A path starts with a key of the contract');
  }

  return first;
}

/** Adds a contract to an edge: at the end, or right after `after` (a contract id). */
export function addContract(file: ContractsFile, graph: SchemaGraph, a: AddContractArgs): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, a.edgeId);
  const list = listOf(draft, a.edgeId);

  assertNewId(list ?? [], a.contract.id, 'contract');
  let at = list?.length ?? 0;

  if (a.after !== undefined) {
    const after = list?.findIndex((c) => isRecord(c) && c['id'] === a.after) ?? -1;

    if (after < 0) {
      throw new ModelError(
        MODEL_OP_ERROR.contractNotFound,
        `Contract "${a.after}" not found on the edge`,
      );
    }

    at = after + 1;
  }

  const added = clone(a.contract);

  if (list === undefined) {
    draft.edges[a.edgeId] = [added];
  } else {
    list.splice(at, 0, added);
  }
}

/**
 * Sets the value at a path inside a contract. `''` or `undefined` removes an optional key (А-06: the text is not
 * trimmed); a required key of the form or of a part (`required.ts`) keeps `''`, so the contract stays readable;
 * a required key that takes no text (a direction, the first message of a WebSocket) cannot be cleared: `invalid_path`.
 * The last step is a key, and not `id`; `form` of the contract is never written. A block or an object on the way
 * that does not exist yet is created. Shared content, name and channel of a queue message go to the whole group.
 */
export function setContractValue(
  file: ContractsFile,
  graph: SchemaGraph,
  a: SetContractValueArgs,
): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, a.edgeId);
  const top = assertRootPath(a.path);
  const key = a.path[a.path.length - 1];

  if (typeof key !== 'string' || key === 'id' || FORBIDDEN_KEYS.has(key)) {
    throw invalidPath('The last step of the path is a key other than "id"');
  }

  if (a.path.length === 1 && key === 'form') {
    throw invalidPath('The form of a contract is not set');
  }

  const form = findContract(draft, a.edgeId, a.contractId).raw['form'];
  const parent = a.path.slice(0, -1);
  const blank = a.value === undefined || a.value === '';
  const requirement = blank ? requirementOf(form, parent, key) : null;

  if (requirement === REQUIREMENT.other) {
    throw invalidPath(`The required key "${key}" cannot be cleared`);
  }

  const required = requirement === REQUIREMENT.text;
  const remove = blank && !required;
  const value = required ? '' : a.value;
  const at = indexPath(findContract(draft, a.edgeId, a.contractId), parent);
  const writes = affectedRoots(draft, graph, a.edgeId, a.contractId, top).map((r) => {
    const w = walk(r.raw, r.link, at);

    if (w.found) {
      const node = w.node;

      if (!isRecord(node)) {
        throw invalidPath('The value is set inside an object');
      }

      if (remove) {
        if (!Object.hasOwn(node, key)) {
          return () => {};
        }

        // The object is replaced by a copy without the key: the reverse patch then restores the order of the keys.
        return () => {
          write(w.link, Object.fromEntries(Object.entries(plain(node)).filter(([k]) => k !== key)));
        };
      }

      return () => {
        node[key] = clone(value);
      };
    }

    if (remove) {
      return () => {};
    }

    return () => {
      let cur = w.holder;

      for (const k of w.creates) {
        cur[k] = {};
        cur = cur[k] as RawRecord;
      }

      cur[key] = clone(value);
    };
  });

  for (const w of writes) {
    w();
  }
}

/** Removes the contract from the edge; the key of the edge goes with the last one. A message of a queue loses only this copy (FR-73). */
export function removeContract(file: ContractsFile, graph: SchemaGraph, a: EdgeContractRef): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, a.edgeId);
  const { list, index } = findContract(draft, a.edgeId, a.contractId);

  if (list.length === 1) {
    delete draft.edges[a.edgeId];
  } else {
    list.splice(index, 1);
  }
}

/**
 * A copy right after the source with a new id (FR-126). The title becomes `<title> <titleSuffix>` (no title, no
 * change; S-21.2); a message of a queue also gets `<name><queueNameSuffix>`, a new message of the queue (FR-127).
 * When the queue already has that name in the same channel, on any edge, a number follows: 2, 3, … (SSD-807).
 */
export function duplicateContract(
  file: ContractsFile,
  graph: SchemaGraph,
  a: DuplicateContractArgs,
): void {
  const draft = file as ContractsDraft;
  const edge = assertEdge(graph, a.edgeId);
  const { list, index, raw } = findContract(draft, a.edgeId, a.contractId);

  assertNewId(list, a.newId, 'copy');
  const copy = structuredClone(plain(raw));

  copy['id'] = a.newId;
  const title = copy['title'];

  if (typeof title === 'string' && title !== '') {
    copy['title'] = `${title} ${a.titleSuffix}`;
  }

  const member = memberOf(edge, queueEndOf(graph, edge), copy);

  // A message without a name is in no group: the copy needs no suffix to stay out of the group of the source.
  if (member !== null && isNamed(member.name)) {
    const queueId = member.queueEnd === EDGE_END.from ? edge.from.node : edge.to.node;
    const taken = new Set(
      queueMembers(graph, plain(draft) as ContractsFile, queueId)
        .filter((m) => m.channel === member.channel)
        .map((m) => m.name),
    );
    const base = `${member.name}${a.queueNameSuffix}`;
    let name = base;

    for (let n = 2; taken.has(name); n++) {
      name = `${base}${n}`;
    }

    copy['name'] = name;
  }

  list.splice(index + 1, 0, copy);
}

/** Moves the contract to the index `to` of the list of its edge (FR-128). */
export function moveContract(file: ContractsFile, graph: SchemaGraph, a: MoveContractArgs): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, a.edgeId);
  const { list, index } = findContract(draft, a.edgeId, a.contractId);

  assertIndex(a.to, list.length);

  if (a.to === index) {
    return;
  }

  const [item] = list.splice(index, 1);

  list.splice(a.to, 0, item);
}

function listTarget(r: FoundPart, path: ContractPath): PartListTarget {
  const w = walk(r.raw, r.link, path);

  if (!w.found) {
    return { holder: w.holder, creates: w.creates };
  }

  if (!Array.isArray(w.node)) {
    throw invalidPath('The path does not lead to a list of parts');
  }

  return { list: w.node };
}

/** `own` is the list of the copy that is edited; `targets` are the lists of every copy of the group (own included). */
function partRoots(
  draft: ContractsDraft,
  graph: SchemaGraph,
  a: ContractPartListArgs,
): PartListTargets {
  assertEdge(graph, a.edgeId);
  const top = assertRootPath(a.path);
  const roots = affectedRoots(draft, graph, a.edgeId, a.contractId, top);
  const mine = findContract(draft, a.edgeId, a.contractId);
  const at = indexPath(mine, a.path);

  return { own: listTarget(mine, at), targets: roots.map((r) => listTarget(r, at)) };
}

/**
 * The position of a part in the list of the copy that is edited; the other copies of the group get the same one.
 * A string is always an id; anything else is the place of the part and has to be an item of the list.
 */
function ownPartAt(own: PartListTarget, part: ContractPartAddress): number {
  if (typeof part !== 'string') {
    if (!('list' in own) || !Number.isInteger(part) || part < 0 || part >= own.list.length) {
      throw invalidPath(`Index ${String(part)} is not an item of the list`);
    }

    return part;
  }

  const at = 'list' in own ? partIndex(own.list, part) : -1;

  if (at < 0) {
    throw new ModelError(MODEL_OP_ERROR.partNotFound, `Part "${part}" is not there`);
  }

  return at;
}

function listAt(t: PartListTarget, at: number): unknown[] {
  if (!('list' in t) || at >= t.list.length) {
    throw invalidPath(`Index ${at} is not an item of the list`);
  }

  return t.list;
}

/** Adds a part (a field, a response, an error, a reply) at the end of the list at the path; a missing list is created. */
export function addContractPart(
  file: ContractsFile,
  graph: SchemaGraph,
  a: AddContractPartArgs,
): void {
  const draft = file as ContractsDraft;
  const { targets } = partRoots(draft, graph, a);
  const writes = targets.map((t) => {
    if ('list' in t) {
      assertNewId(t.list, a.part.id, 'part');
    } else {
      assertNewId([], a.part.id, 'part');
    }

    return () => {
      if ('list' in t) {
        t.list.push(clone(a.part));

        return;
      }

      let cur = t.holder;

      for (const k of t.creates.slice(0, -1)) {
        cur[k] = {};
        cur = cur[k] as RawRecord;
      }

      cur[t.creates[t.creates.length - 1]!] = [clone(a.part)];
    };
  });

  for (const w of writes) {
    w();
  }
}

/** Removes the part from the list at the path (FR-33): `partId` is its id, or its place for a repeat of an id. */
export function removeContractPart(
  file: ContractsFile,
  graph: SchemaGraph,
  a: RemoveContractPartArgs,
): void {
  const draft = file as ContractsDraft;
  const { own, targets } = partRoots(draft, graph, a);
  const at = ownPartAt(own, a.partId);
  const writes = targets.map((t) => {
    const list = listAt(t, at);

    return () => {
      list.splice(at, 1);
    };
  });

  for (const w of writes) {
    w();
  }
}

/** Moves the part (named as for removal) to the index `to` of its list (FR-40). */
export function moveContractPart(
  file: ContractsFile,
  graph: SchemaGraph,
  a: MoveContractPartArgs,
): void {
  const draft = file as ContractsDraft;
  const { own, targets } = partRoots(draft, graph, a);
  const at = ownPartAt(own, a.partId);
  const writes = targets.map((t) => {
    const list = listAt(t, at);

    assertIndex(a.to, list.length);

    return () => {
      if (a.to === at) {
        return;
      }

      const [part] = list.splice(at, 1);

      list.splice(a.to, 0, part);
    };
  });

  for (const w of writes) {
    w();
  }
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

  return isRecord(value) && Object.values(value).every(isBlank);
}

const hasNoContent = (raw: RawRecord): boolean => Object.values(sharedContent(raw)).every(isBlank);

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
  a: JoinQueueMessageArgs,
): void {
  const draft = file as ContractsDraft;

  if (a.path !== undefined) {
    setContractValue(file, graph, { ...a, path: a.path, value: a.value });
  }

  const edge = assertEdge(graph, a.edgeId);
  const found = findContract(draft, a.edgeId, a.contractId);
  const doc = plain(draft) as ContractsFile;
  const mine = memberOf(edge, queueEndOf(graph, edge), plain(found.raw));

  if (mine === null || !isNamed(mine.name)) {
    return;
  }

  if (!hasNoContent(mine.raw)) {
    return;
  }

  const queueId = mine.queueEnd === EDGE_END.from ? edge.from.node : edge.to.node;
  const sameKey = queueMembers(graph, doc, queueId).filter(
    (m) => m.channel === mine.channel && m.name === mine.name,
  );
  const source = sameKey.find((m) => !hasNoContent(m.raw));

  if (source === undefined) {
    return;
  }

  const copies =
    a.path === undefined ? [mine] : sameKey.filter((m) => sameContent(m.raw, mine.raw));

  for (const m of copies) {
    const own = Object.entries(m.raw).filter(([k]) => isOwnKey(k));

    write(findCopy(draft, m.copy).link, {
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
  a: AttachQueueMessageArgs,
): void {
  const draft = file as ContractsDraft;
  const edge = assertEdge(graph, a.edgeId);
  const queueEnd = queueEndOf(graph, edge);

  if (queueEnd === null) {
    throw new ModelError(
      MODEL_OP_ERROR.notFound,
      `Edge "${a.edgeId}" does not have exactly one Queue end`,
    );
  }

  const queueId = queueEnd === EDGE_END.from ? edge.from.node : edge.to.node;
  const sourceEdge = assertEdge(graph, a.source.edgeId);
  const found = findContract(draft, a.source.edgeId, a.source.contractId);
  const source = memberOf(sourceEdge, queueEndOf(graph, sourceEdge), plain(found.raw));
  const sourceQueue =
    source?.queueEnd === EDGE_END.from ? sourceEdge.from.node : sourceEdge.to.node;

  // A message without a name shares nothing with anyone: there is no message to attach to.
  if (source === null || sourceQueue !== queueId || !isNamed(source.name)) {
    throw new ModelError(
      MODEL_OP_ERROR.contractNotFound,
      `Contract "${a.source.contractId}" is not a message of the queue "${queueId}"`,
    );
  }

  const list = listOf(draft, a.edgeId);

  assertNewId(list ?? [], a.newId, 'message');
  const created: RawRecord = { id: a.newId, form: EDGE_TYPE.async, name: source.name };

  if (typeof source.raw['channel'] === 'string') {
    created['channel'] = source.raw['channel'];
  }

  created['direction'] = directionFor(a.role, queueEnd);
  Object.assign(created, clone(sharedContent(source.raw)));

  if (list === undefined) {
    draft.edges[a.edgeId] = [created];
  } else {
    list.push(created);
  }
}

const KNOWN_FORMS: ReadonlySet<string> = new Set(CONTRACT_FORM_KEYS);

/** forward ↔ backward; any other value (a damaged contract) stays as it is. */
function flipDirection(holder: unknown): void {
  if (!isRecord(holder)) {
    return;
  }

  const direction = holder['direction'];

  if (direction === MESSAGE_DIRECTION.forward) {
    holder['direction'] = MESSAGE_DIRECTION.backward;
  } else if (direction === MESSAGE_DIRECTION.backward) {
    holder['direction'] = MESSAGE_DIRECTION.forward;
  }
}

/** The other side of the responsibility for `from` and `to`; any other key stays itself. */
function oppositeSide(key: string): string {
  if (key === 'from') {
    return 'to';
  }

  if (key === 'to') {
    return 'from';
  }

  return key;
}

/** `from` ↔ `to` of the responsibility; a key that is not there stays not there (`{to}` becomes `{from}`). */
function flipResponsibility(raw: RawRecord): void {
  const r = raw['responsibility'];

  if (!isRecord(r)) {
    return;
  }

  const hasFrom = Object.hasOwn(r, 'from');
  const hasTo = Object.hasOwn(r, 'to');

  if (hasFrom && hasTo) {
    const from = r['from'];

    r['from'] = r['to'];
    r['to'] = from;
  } else if (hasFrom || hasTo) {
    // Renamed in place: the other keys keep their order, so the second reversal gives the first text back.
    raw['responsibility'] = Object.fromEntries(
      Object.entries(r).map(([k, v]) => [oppositeSide(k), v]),
    );
  }
}

/**
 * FR-138 (3.5): every contract of the edge turns with the arrow: `responsibility.from` ↔ `to`; a WebSocket also
 * `message.direction` and `replies[].direction`; an Async message `direction`. Nothing else is written, so the
 * shared content of a queue message and the role of a copy (direction against the swapped ends) stay as they were.
 * An edge without contracts is not an error. Checks: not_found, invalid_id, then unknown_form: a contract of a form
 * the app does not know (FR-95), and an entry without a string `form` (not an object, no `form`), refuses the whole
 * step: its direction is unknown and the rest would turn the edge half way (Q2). A contract of a known form that
 * does not pass its schema is not refused: the keys that are there turn, the others are left, and a value that is
 * not a direction stays.
 */
export function reverseEdgeContracts(
  file: ContractsFile,
  graph: SchemaGraph,
  a: ReverseEdgeContractsArgs,
): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, a.edgeId);
  const list = listOf(draft, a.edgeId);

  if (list === undefined) {
    return;
  }

  for (const c of list) {
    const form = isRecord(c) ? c['form'] : undefined;

    if (typeof form !== 'string' || !KNOWN_FORMS.has(form)) {
      throw new ModelError(
        MODEL_OP_ERROR.unknownForm,
        `A contract of the form ${JSON.stringify(form)} on edge "${a.edgeId}" cannot be reversed`,
      );
    }
  }

  for (const c of list) {
    if (!isRecord(c)) {
      continue;
    }

    flipResponsibility(c);

    if (c['form'] === EDGE_TYPE.async) {
      flipDirection(c);
    } else if (c['form'] === EDGE_TYPE.websocket) {
      flipDirection(c['message']);
      const replies = c['replies'];

      if (Array.isArray(replies)) {
        for (const reply of replies) {
          flipDirection(reply);
        }
      }
    }
  }
}
