import type * as z from 'zod/mini';
import type {
  ModelIssue,
  ModelErrorCode,
  ParseResult,
  ModelWarningCode,
  ReservedKeyIssue,
  PendingKeyWalk,
} from '../../common/types/model/schema/parse-result';
import type { ProjectFile } from '../../common/types/model/schema/project-file';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import { MODEL_ERROR } from '../../common/constants/model/model-error';
import { EDGE_END } from '../../common/constants/model/edge-end';
import { MODEL_WARNING } from '../../common/constants/model/model-warning';
import { isReservedId } from '../ids';
import { ProjectFileSchema, SchemaFileSchema } from './format';

// A "__proto__" layout key with no element is dropped by z.record unreported; see RESERVED_IDS.

const reservedIdIssue = (path: string, id: string): ModelIssue<ModelErrorCode> => ({
  code: MODEL_ERROR.reservedId,
  path,
  message: `Id "${id}" is reserved`,
});

// Zod 4 drops a "__proto__" key from z.record and from the unknown fields of a looseObject, so the
// key would vanish on open -> save. In the raw value after JSON.parse it is an ordinary own
// property; the whole raw file is walked (own keys only, iteratively: nesting depth is not ours to limit).
const RESERVED_KEY = '__proto__';

/** Shared with the contracts file: its parser forbids the same key for the same reason. */
export function reservedKeyIssues(input: unknown): ModelIssue<ModelErrorCode>[] {
  return reservedKeys(input).map(({ issue }) => issue);
}

function reservedKeys(input: unknown) {
  const found: ReservedKeyIssue[] = [];
  const stack: PendingKeyWalk[] = [{ value: input, path: [] }];

  while (stack.length > 0) {
    const { value, path } = stack.pop()!;

    if (typeof value !== 'object' || value === null) {
      continue;
    }

    const keys = Object.keys(value);

    // Pushed in reverse so that issues come out in document order.
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i]!;
      const child = Array.isArray(value) ? Number(key) : key;

      stack.push({ value: (value as Record<string, unknown>)[key], path: [...path, child] });
    }

    if (!Array.isArray(value) && Object.hasOwn(value, RESERVED_KEY)) {
      found.push({
        issue: {
          code: MODEL_ERROR.reservedKey,
          path: formatPath([...path, RESERVED_KEY]),
          message: `Key "${RESERVED_KEY}" is reserved`,
        },
        at: path,
      });
    }
  }

  return found;
}

/** The section is the first part of the path as a whole: a key "layoutOld" or "nodes.x" is none. */
function inSection(
  issue: ModelIssue<ModelErrorCode>,
  [section, index]: PropertyKey[],
  word: string,
): ModelIssue<ModelErrorCode> {
  if (section !== 'nodes' && section !== 'edges' && section !== 'layout') {
    return issue;
  }

  return { ...issue, reserved: { section, word, at: typeof index === 'number' ? index : 0 } };
}

export function formatPath(path: readonly PropertyKey[]): string {
  let out = '';

  for (const part of path) {
    if (typeof part === 'number') {
      out += `[${part}]`;
    } else {
      out += out === '' ? String(part) : `.${String(part)}`;
    }
  }

  return out;
}

export function structuralErrors(error: z.core.$ZodError): ModelIssue<ModelErrorCode>[] {
  return error.issues.map((i) => ({
    code: MODEL_ERROR.invalidShape,
    path: formatPath(i.path),
    message: i.message,
  }));
}

// An invalid `contractCount` is read as absent: the schema leaves the key with an `undefined` value,
// and the parsed edge must look like one that never had it.
function withoutBadContractCount(file: SchemaFile): SchemaFile {
  const bad = (e: SchemaFile['edges'][number]) =>
    'contractCount' in e && e.contractCount === undefined;

  if (!file.edges.some(bad)) {
    return file;
  }

  return {
    ...file,
    edges: file.edges.map((e) => {
      if (!bad(e)) {
        return e;
      }

      const rest: Partial<typeof e> = { ...e };

      delete rest.contractCount;

      return rest as typeof e;
    }),
  };
}

/** Validates the structure only; integrity checks (unique ids, edge ends, layout) are in parseSchemaFile. */
export function parseSchemaFile(input: unknown): ParseResult<SchemaFile> {
  const keyIssues = reservedKeys(input).map(({ issue, at }) => inSection(issue, at, RESERVED_KEY));
  const parsed = SchemaFileSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, errors: [...keyIssues, ...structuralErrors(parsed.error)] };
  }

  const file = withoutBadContractCount(parsed.data);

  const errors: ModelIssue<ModelErrorCode>[] = [...keyIssues];
  const owners = new Map<string, string>();
  const register = (id: string, section: 'nodes' | 'edges', i: number) => {
    const path = `${section}[${i}].id`;

    if (isReservedId(id)) {
      errors.push(inSection(reservedIdIssue(path, id), [section, i], id));
    }

    const first = owners.get(id);

    if (first === undefined) {
      owners.set(id, path);
    } else {
      errors.push({
        code: MODEL_ERROR.duplicateId,
        path,
        message: `Duplicate id "${id}" (first used at ${first})`,
      });
    }
  };

  file.nodes.forEach((n, i) => register(n.id, 'nodes', i));
  file.edges.forEach((e, i) => register(e.id, 'edges', i));

  const nodeIds = new Set(file.nodes.map((n) => n.id));

  file.edges.forEach((e, i) => {
    for (const end of [EDGE_END.from, EDGE_END.to] as const) {
      if (!nodeIds.has(e[end].node)) {
        errors.push({
          code: MODEL_ERROR.danglingEdge,
          path: `edges[${i}].${end}.node`,
          message: `Edge end points to unknown node "${e[end].node}"`,
        });
      }
    }
  });

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const edgeIds = new Set(file.edges.map((e) => e.id));
  const warnings: ModelIssue<ModelWarningCode>[] = [];
  const prune = <V>(entries: Record<string, V>, known: Set<string>, section: string) => {
    const kept: Record<string, V> = {};

    for (const [id, value] of Object.entries(entries)) {
      if (known.has(id)) {
        kept[id] = value;
      } else {
        warnings.push({
          code: MODEL_WARNING.orphanLayout,
          path: `layout.${section}.${id}`,
          message: `Layout entry for unknown ${section === 'nodes' ? 'node' : 'edge'} "${id}" was dropped`,
        });
      }
    }

    return kept;
  };

  const layout = {
    ...file.layout,
    nodes: prune(file.layout.nodes, nodeIds, 'nodes'),
    edges: prune(file.layout.edges, edgeIds, 'edges'),
  };

  return { ok: true, data: { ...file, layout }, warnings };
}

/** `sharedFiles`: entries that name one `file` pass; only for a caller that leaves but one of them (SSD-796). */
export function parseProjectFile(input: unknown, sharedFiles?: boolean): ParseResult<ProjectFile> {
  const keyIssues = reservedKeyIssues(input);
  const parsed = ProjectFileSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, errors: [...keyIssues, ...structuralErrors(parsed.error)] };
  }

  const errors: ModelIssue<ModelErrorCode>[] = [...keyIssues];
  const seen = { id: new Map<string, number>(), file: new Map<string, number>() };

  parsed.data.schemas.forEach((entry, i) => {
    if (isReservedId(entry.id)) {
      errors.push(reservedIdIssue(`schemas[${i}].id`, entry.id));
    }

    for (const key of ['id', 'file'] as const) {
      const first = seen[key].get(entry[key]);

      if (first === undefined) {
        seen[key].set(entry[key], i);
      } else if (!sharedFiles || key === 'id') {
        errors.push({
          code: key === 'id' ? MODEL_ERROR.duplicateId : MODEL_ERROR.duplicateFile,
          path: `schemas[${i}].${key}`,
          message: `Duplicate ${key} "${entry[key]}" (first used at schemas[${first}].${key})`,
        });
      }
    }
  });

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, data: parsed.data, warnings: [] };
}
