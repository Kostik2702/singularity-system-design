import type { ContractFormKey } from '../../common/types/model/contracts/contract';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { ProjectFile } from '../../common/types/model/schema/project-file';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import type { JsonEmitter, GlobalWithScheduler } from '../../common/types/storage/serialize';
import type { UncheckedContract } from '../../common/types/model/contracts/contract-read';
import type { EncodeSlicedOptions } from '../../common/types/storage/encode-sliced';
import {
  CONTRACTS_FILE_KEYS,
  CONTRACT_FORM_WRITE_KEYS,
  CONTRACT_PART_KEYS,
  EDGE_END_KEYS,
  EDGE_KEYS,
  EDGE_LAYOUT_KEYS,
  LAYOUT_KEYS,
  NODE_KEYS,
  POSITION_KEYS,
  PROJECT_FILE_KEYS,
  SCHEMA_FILE_KEYS,
  unmarkExactNumbers,
} from '../../model';

// Own emitter instead of JSON.stringify over a rebuilt object: a JS object lists integer-like
// keys ("9", "10") first in ascending order, so layout entries could not follow the `nodes` array.
// Leaves go to JSON.stringify (escaping, numbers); structure and key order are decided here.

const INDENT = '  ';

/** Own keys with a defined value, the same ones JSON.stringify would write. */
const definedKeys = (obj: object): string[] =>
  Object.keys(obj).filter((k) => (obj as Record<string, unknown>)[k] !== undefined);

// Default sort compares UTF-16 code units, locale-free.
const byCodeUnits = (keys: string[]): string[] => keys.sort();

function emitMembers(
  keys: readonly string[],
  obj: Record<string, unknown>,
  depth: number,
  emitValue: (key: string) => JsonEmitter,
): string {
  if (keys.length === 0) {
    return '{}';
  }

  const pad = INDENT.repeat(depth + 1);
  const members = keys.map(
    (key) => `${pad}${JSON.stringify(key)}: ${emitValue(key)(obj[key], depth + 1)}`,
  );

  return `{\n${members.join(',\n')}\n${INDENT.repeat(depth)}}`;
}

/** Any JSON value; object keys by code units. Used where the format has no known keys (props, unknown fields). */
const emitAny: JsonEmitter = (value, depth) => {
  if (Array.isArray(value)) {
    return emitArray(value, depth, emitAny);
  }

  if (typeof value === 'object' && value !== null) {
    const obj = value as Record<string, unknown>;

    return emitMembers(byCodeUnits(definedKeys(obj)), obj, depth, () => emitAny);
  }

  // undefined / functions inside arrays become null, as in JSON.stringify.
  return JSON.stringify(value) ?? 'null';
};

function emitArray(items: readonly unknown[], depth: number, emitItem: JsonEmitter): string {
  if (items.length === 0) {
    return '[]';
  }

  const pad = INDENT.repeat(depth + 1);
  // Index loop, as JSON.stringify: a hole is read as undefined (-> null), and an own Symbol.iterator is not consulted.
  const lines: string[] = [];

  for (let i = 0; i < items.length; i++) {
    lines.push(`${pad}${emitItem(items[i], depth + 1)}`);
  }

  return `[\n${lines.join(',\n')}\n${INDENT.repeat(depth)}]`;
}

/**
 * Object with a fixed key order: `known` first (as listed), then unknown keys by code units.
 * `children` overrides the emitter for specific keys; the rest use `emitAny`.
 */
const record =
  (known: readonly string[], children: Record<string, JsonEmitter> = {}): JsonEmitter =>
  (value, depth) => {
    // An array here is a damaged file kept as it came (contracts are checked lazily); keys "0", "1" would rewrite it.
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return emitAny(value, depth);
    }

    const obj = value as Record<string, unknown>;
    const present = new Set(definedKeys(obj));
    const keys = [
      ...known.filter((k) => present.has(k)),
      ...byCodeUnits([...present].filter((k) => !known.includes(k))),
    ];

    return emitMembers(
      keys,
      obj,
      depth,
      (key) => (Object.hasOwn(children, key) ? children[key] : undefined) ?? emitAny,
    );
  };

const arrayOf =
  (emitItem: JsonEmitter): JsonEmitter =>
  (value, depth) =>
    Array.isArray(value) ? emitArray(value, depth, emitItem) : emitAny(value, depth);

/**
 * Object keyed by element id, written in the order of `ids` (the element array). Entries whose
 * id is not in the array cannot come from a parsed file (the model drops them); they are kept,
 * after the ordered ones by code units, so nothing is lost silently.
 */
const keyedBy =
  (ids: readonly string[], emitEntry: JsonEmitter): JsonEmitter =>
  (value, depth) => {
    if (typeof value !== 'object' || value === null) {
      return emitAny(value, depth);
    }

    const obj = value as Record<string, unknown>;
    const present = new Set(definedKeys(obj));
    const listed = new Set<string>();
    const ordered: string[] = [];

    for (const id of ids) {
      if (present.has(id) && !listed.has(id)) {
        listed.add(id);
        ordered.push(id);
      }
    }

    const keys = [...ordered, ...byCodeUnits([...present].filter((k) => !listed.has(k)))];

    return emitMembers(keys, obj, depth, () => emitEntry);
  };

const idsOf = (items: unknown): string[] =>
  Array.isArray(items)
    ? items.flatMap((item: Pick<UncheckedContract, 'id'>) =>
        typeof item?.id === 'string' ? [item.id] : [],
      )
    : [];

const position = record(POSITION_KEYS);
const edgeEnd = record(EDGE_END_KEYS);
const node = record(NODE_KEYS);
const edge = record(EDGE_KEYS, {
  from: edgeEnd,
  to: edgeEnd,
});
const edgeLayout = record(EDGE_LAYOUT_KEYS, { waypoints: arrayOf(position) });

/** Canonical text of a schema file: 2-space indent, LF, trailing newline, stable key order. */
export function serializeSchema(schema: SchemaFile): string {
  const layout = record(LAYOUT_KEYS, {
    nodes: keyedBy(idsOf(schema.nodes), position),
    edges: keyedBy(idsOf(schema.edges), edgeLayout),
  });
  const file = record(SCHEMA_FILE_KEYS, {
    nodes: arrayOf(node),
    edges: arrayOf(edge),
    layout,
  });

  return `${unmarkExactNumbers(file(schema, 0))}\n`;
}

/** Canonical text of project.json, same conventions as `serializeSchema`. */
export function serializeProject(project: ProjectFile): string {
  const file = record(PROJECT_FILE_KEYS, {
    // own list, not PROJECT_SCHEMA_ENTRY_KEYS: `updatedAt` is written among the unknown keys (bytes of old files)
    schemas: arrayOf(record(['id', 'file', 'name'])),
  });

  return `${unmarkExactNumbers(file(project, 0))}\n`;
}

// Contracts file. Same emitter, driven by the key tuples of the model (CONTRACT_FORM_WRITE_KEYS, CONTRACT_PART_KEYS).
// A contract that is not of a known form, or has a damaged part, is kept as `emitAny` writes it: nothing is dropped.
// The emitters know nothing of the marks of exact numbers: the text they make is unmarked, here as above.

const fields = arrayOf(record(CONTRACT_PART_KEYS.field));
const codes = arrayOf(record(CONTRACT_PART_KEYS.code));
const responsibility = record(CONTRACT_PART_KEYS.responsibility);
const grpcPart = record(CONTRACT_PART_KEYS.grpcPart, { fields });
const wsMessage = record(CONTRACT_PART_KEYS.wsMessage, { fields });

const formEmitters: Readonly<Record<ContractFormKey, JsonEmitter>> = {
  http: record(CONTRACT_FORM_WRITE_KEYS.http, {
    responsibility,
    pathParams: fields,
    query: fields,
    headers: fields,
    body: fields,
    responses: arrayOf(record(CONTRACT_PART_KEYS.httpResponse, { headers: fields, body: fields })),
  }),
  grpc: record(CONTRACT_FORM_WRITE_KEYS.grpc, {
    responsibility,
    metadata: fields,
    request: grpcPart,
    response: grpcPart,
    errors: arrayOf(record(CONTRACT_PART_KEYS.grpcError)),
  }),
  websocket: record(CONTRACT_FORM_WRITE_KEYS.websocket, {
    responsibility,
    message: wsMessage,
    replies: arrayOf(record(CONTRACT_PART_KEYS.wsReply, { fields })),
    errors: codes,
  }),
  async: record(CONTRACT_FORM_WRITE_KEYS.async, {
    responsibility,
    headers: fields,
    payload: fields,
    errors: codes,
  }),
  data: record(CONTRACT_FORM_WRITE_KEYS.data, {
    responsibility,
    condition: fields,
    data: fields,
    result: fields,
    errors: codes,
  }),
  generic: record(CONTRACT_FORM_WRITE_KEYS.generic, {
    responsibility,
    input: fields,
    output: fields,
    errors: codes,
  }),
};

const contract: JsonEmitter = (value, depth) => {
  const form =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Pick<UncheckedContract, 'form'>).form
      : undefined;
  const emit =
    typeof form === 'string' && Object.hasOwn(formEmitters, form)
      ? formEmitters[form as ContractFormKey]
      : emitAny;

  return emit(value, depth);
};

/** `edges` of a contracts file: entries by edge id in code-unit order, whatever the order of the schema's edges. */
const contractsByEdge: JsonEmitter = (value, depth) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return emitAny(value, depth);
  }

  const obj = value as Record<string, unknown>;

  return emitMembers(byCodeUnits(definedKeys(obj)), obj, depth, () => arrayOf(contract));
};

/** Canonical text of a contracts file, same conventions as `serializeSchema`; the bytes depend on the document only. */
export function serializeContracts(doc: ContractsFile): string {
  const file = record(CONTRACTS_FILE_KEYS, { edges: contractsByEdge });

  return `${unmarkExactNumbers(file(doc, 0))}\n`;
}

const DEFAULT_SLICE_MS = 8;

// A raw NUL cannot occur in the skeleton text otherwise: JSON.stringify escapes control characters in strings and keys.
const EDGES_HERE = '\u0000edges\u0000';

/** The next task of the page: `scheduler.yield` where there is one, a zero timeout elsewhere (WebKit of Tauri). */
export function yieldToEventLoop(): Promise<void> {
  const scheduler = (globalThis as GlobalWithScheduler).scheduler;

  if (typeof scheduler?.yield === 'function') {
    return scheduler.yield();
  }

  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * The text of `serializeContracts`, byte for byte, with the main thread given back between the entries of `edges`
 * once a slice has run `sliceMs` (default 8 ms; 3.2.9). The document is immutable, so an edit made while this waits
 * does not reach the text: the writer compares the revision of the part after the write (К-08).
 */
export async function serializeContractsSliced(
  doc: ContractsFile,
  options: Pick<EncodeSlicedOptions, 'sliceMs' | 'yieldToMain'> = {},
): Promise<string> {
  const { sliceMs = DEFAULT_SLICE_MS, yieldToMain = yieldToEventLoop } = options;
  const edges: unknown = doc.edges;

  // not an object of entries: a damaged file kept as it came (`contractsByEdge`), nothing to cut into slices
  if (typeof edges !== 'object' || edges === null || Array.isArray(edges)) {
    return serializeContracts(doc);
  }

  const skeleton = unmarkExactNumbers(
    record(CONTRACTS_FILE_KEYS, { edges: () => EDGES_HERE })(doc, 0),
  );
  const entries = edges as Record<string, unknown>;
  const keys = byCodeUnits(definedKeys(entries));
  let text = '{}';

  if (keys.length > 0) {
    // members as `emitMembers` writes them at depth 1; a finished slice is joined into `text` (a rope), so no one
    // task copies the whole file
    const pad = INDENT.repeat(2);
    const entry = arrayOf(contract);
    let joined = '';
    let slice: string[] = [];
    let sliceStart = performance.now();

    for (const key of keys) {
      slice.push(`${pad}${JSON.stringify(key)}: ${unmarkExactNumbers(entry(entries[key], 2))}`);

      if (performance.now() - sliceStart >= sliceMs) {
        joined += `${joined === '' ? '' : ',\n'}${slice.join(',\n')}`;
        slice = [];
        await yieldToMain();
        sliceStart = performance.now();
      }
    }

    if (slice.length > 0) {
      joined += `${joined === '' ? '' : ',\n'}${slice.join(',\n')}`;
    }

    text = `{\n${joined}\n${INDENT}}`;
  }

  const at = skeleton.indexOf(EDGES_HERE);

  return `${skeleton.slice(0, at)}${text}${skeleton.slice(at + EDGES_HERE.length)}\n`;
}
