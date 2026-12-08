import type { z } from 'zod';
import {
  ProjectFileSchema,
  SchemaFileSchema,
  type ProjectFile,
  type SchemaFile,
} from './format';

/** Machine-readable kind of a problem, so callers need not parse `message`. */
export type ModelIssueCode =
  | 'invalid_shape'
  | 'duplicate_id'
  | 'duplicate_file'
  | 'dangling_edge'
  | 'orphan_layout'
  | 'reserved_id'
  | 'reserved_key';

/** A problem at a place in the file. `path` is human-readable, e.g. `nodes[1].name`, `edges[0].to.node`. */
export interface ModelIssue {
  code: ModelIssueCode;
  path: string;
  message: string;
}

export type ParseResult<T> =
  | { ok: true; data: T; warnings: ModelIssue[] }
  | { ok: false; errors: ModelIssue[] };

// z.record silently drops a "__proto__" key, so a layout entry under that id would be lost
// without a warning (a "__proto__" layout key with no element is dropped the same way, unreported).
// "constructor" and "prototype" are reserved too: Immer's applyPatches refuses a patch whose path passes
// through them, so undo/redo of a layout edit under such an id would fail. The ids are reserved for the whole format.
const RESERVED_IDS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

const reservedIdIssue = (path: string, id: string): ModelIssue => ({
  code: 'reserved_id',
  path,
  message: `Id "${id}" is reserved`,
});

// Zod 4 drops a "__proto__" key from z.record and from the unknown fields of a looseObject, so the
// key would vanish on open -> save. In the raw value after JSON.parse it is an ordinary own
// property; the whole raw file is walked (own keys only, iteratively: nesting depth is not ours to limit).
const RESERVED_KEY = '__proto__';

function reservedKeyIssues(input: unknown): ModelIssue[] {
  const issues: ModelIssue[] = [];
  const stack: { value: unknown; path: PropertyKey[] }[] = [{ value: input, path: [] }];
  while (stack.length > 0) {
    const { value, path } = stack.pop()!;
    if (typeof value !== 'object' || value === null) continue;
    const keys = Object.keys(value);
    // Pushed in reverse so that issues come out in document order.
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i]!;
      const child = Array.isArray(value) ? Number(key) : key;
      stack.push({ value: (value as Record<string, unknown>)[key], path: [...path, child] });
    }
    if (!Array.isArray(value) && Object.hasOwn(value, RESERVED_KEY)) {
      issues.push({
        code: 'reserved_key',
        path: formatPath([...path, RESERVED_KEY]),
        message: `Key "${RESERVED_KEY}" is reserved`,
      });
    }
  }
  return issues;
}

export function formatPath(path: readonly PropertyKey[]): string {
  let out = '';
  for (const part of path) {
    if (typeof part === 'number') out += `[${part}]`;
    else out += out === '' ? String(part) : `.${String(part)}`;
  }
  return out;
}

function structuralErrors(error: z.ZodError): ModelIssue[] {
  return error.issues.map((i) => ({
    code: 'invalid_shape',
    path: formatPath(i.path),
    message: i.message,
  }));
}

/** Validates the structure only; integrity checks (unique ids, edge ends, layout) are in parseSchemaFile. */
export function parseSchemaFile(input: unknown): ParseResult<SchemaFile> {
  const keyIssues = reservedKeyIssues(input);
  const parsed = SchemaFileSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: [...keyIssues, ...structuralErrors(parsed.error)] };
  }
  const file = parsed.data;

  const errors: ModelIssue[] = [...keyIssues];
  const owners = new Map<string, string>();
  const register = (id: string, path: string) => {
    if (RESERVED_IDS.has(id)) errors.push(reservedIdIssue(path, id));
    const first = owners.get(id);
    if (first === undefined) owners.set(id, path);
    else errors.push({
        code: 'duplicate_id',
        path,
        message: `Duplicate id "${id}" (first used at ${first})`,
      });
  };
  file.nodes.forEach((n, i) => register(n.id, `nodes[${i}].id`));
  file.edges.forEach((e, i) => register(e.id, `edges[${i}].id`));

  const nodeIds = new Set(file.nodes.map((n) => n.id));
  file.edges.forEach((e, i) => {
    for (const end of ['from', 'to'] as const) {
      if (!nodeIds.has(e[end].node)) {
        errors.push({
          code: 'dangling_edge',
          path: `edges[${i}].${end}.node`,
          message: `Edge end points to unknown node "${e[end].node}"`,
        });
      }
    }
  });
  if (errors.length > 0) return { ok: false, errors };

  const edgeIds = new Set(file.edges.map((e) => e.id));
  const warnings: ModelIssue[] = [];
  const prune = <V>(entries: Record<string, V>, known: Set<string>, section: string) => {
    const kept: Record<string, V> = {};
    for (const [id, value] of Object.entries(entries)) {
      if (known.has(id)) kept[id] = value;
      else {
        warnings.push({
          code: 'orphan_layout',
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

export function parseProjectFile(input: unknown): ParseResult<ProjectFile> {
  const keyIssues = reservedKeyIssues(input);
  const parsed = ProjectFileSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: [...keyIssues, ...structuralErrors(parsed.error)] };
  }
  const errors: ModelIssue[] = [...keyIssues];
  const seen = { id: new Map<string, number>(), file: new Map<string, number>() };
  parsed.data.schemas.forEach((entry, i) => {
    if (RESERVED_IDS.has(entry.id)) errors.push(reservedIdIssue(`schemas[${i}].id`, entry.id));
    for (const key of ['id', 'file'] as const) {
      const first = seen[key].get(entry[key]);
      if (first === undefined) seen[key].set(entry[key], i);
      else {
        errors.push({
          code: key === 'id' ? 'duplicate_id' : 'duplicate_file',
          path: `schemas[${i}].${key}`,
          message: `Duplicate ${key} "${entry[key]}" (first used at schemas[${first}].${key})`,
        });
      }
    }
  });
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data: parsed.data, warnings: [] };
}
