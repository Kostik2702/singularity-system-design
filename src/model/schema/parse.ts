import type { z } from 'zod';
import {
  ProjectFileSchema,
  SchemaFileSchema,
  type ProjectFile,
  type SchemaFile,
} from './format';

/** A problem at a place in the file. `path` is human-readable, e.g. `nodes[1].name`, `edges[0].to.node`. */
export interface ModelIssue {
  path: string;
  message: string;
}

export type ParseResult<T> =
  | { ok: true; data: T; warnings: ModelIssue[] }
  | { ok: false; errors: ModelIssue[] };

export function formatPath(path: readonly PropertyKey[]): string {
  let out = '';
  for (const part of path) {
    if (typeof part === 'number') out += `[${part}]`;
    else out += out === '' ? String(part) : `.${String(part)}`;
  }
  return out;
}

function structuralErrors(error: z.ZodError): ModelIssue[] {
  return error.issues.map((i) => ({ path: formatPath(i.path), message: i.message }));
}

/** Validates the structure only; integrity checks (unique ids, edge ends, layout) are in parseSchemaFile. */
export function parseSchemaFile(input: unknown): ParseResult<SchemaFile> {
  const parsed = SchemaFileSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: structuralErrors(parsed.error) };
  const file = parsed.data;

  const errors: ModelIssue[] = [];
  const owners = new Map<string, string>();
  const register = (id: string, path: string) => {
    const first = owners.get(id);
    if (first === undefined) owners.set(id, path);
    else errors.push({ path, message: `Duplicate id "${id}" (first used at ${first})` });
  };
  file.nodes.forEach((n, i) => register(n.id, `nodes[${i}].id`));
  file.edges.forEach((e, i) => register(e.id, `edges[${i}].id`));

  const nodeIds = new Set(file.nodes.map((n) => n.id));
  file.edges.forEach((e, i) => {
    for (const end of ['from', 'to'] as const) {
      if (!nodeIds.has(e[end].node)) {
        errors.push({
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
  const parsed = ProjectFileSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: structuralErrors(parsed.error) };
  return { ok: true, data: parsed.data, warnings: [] };
}
