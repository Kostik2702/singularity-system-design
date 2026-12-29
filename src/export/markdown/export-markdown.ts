import type { MarkdownLabels, ContractsExport } from '../../common/types/export/export-markdown';
import type { ProjectFile, ProjectSchemaEntry } from '../../common/types/model/schema/project-file';
import type { SchemaEdge, SchemaFile, SchemaNode } from '../../common/types/model/schema/schema';
import type { FieldDef } from '../../common/types/model/registry';
import { unmarkExactNumbers } from '../../model/contracts/light';
import { edgeArrow, getEdgeType, getNodeType } from '../../model/registry';

const SPECIAL = /[\\`*_[\]<|]/g;
const TERMINAL = /[.!?…]$/;

/** One line of Markdown-safe text: line breaks become spaces, specials are escaped. */
function inline(text: string): string {
  // whole whitespace runs: a pattern with the break between two `\s*` rescans a run from each of its characters
  const flat = text.replace(/\s+/g, (run) => (/[\r\n\u2028\u2029]/.test(run) ? ' ' : run)).trim();

  return flat.replace(SPECIAL, '\\$&').replace(/^#/, '\\#');
}

/** `text` closed with a period unless it already ends with terminal punctuation. */
function sentence(text: string): string {
  return TERMINAL.test(text) ? text : `${text}.`;
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }

  if (Array.isArray(value) ? value.length === 0 : Object.keys(value).length === 0) {
    return '';
  }

  return unmarkExactNumbers(JSON.stringify(value));
}

/** Props sentences: registry fields first (captioned), then unknown keys as `key: value`, in file order. */
function propSentences(
  props: Readonly<Record<string, unknown>> | undefined,
  fields: readonly Pick<FieldDef, 'key'>[],
  labels: MarkdownLabels,
): string[] {
  if (!props) {
    return [];
  }

  const known = new Set(fields.map((f) => f.key));
  const keys = [...fields.map((f) => f.key), ...Object.keys(props).filter((k) => !known.has(k))];
  const out: string[] = [];

  for (const key of keys) {
    if (!Object.hasOwn(props, key)) {
      continue;
    }

    const value = inline(stringifyValue(props[key]));

    if (value === '') {
      continue;
    }

    const captioned =
      known.has(key) && Object.hasOwn(labels.fields, key) ? labels.fields[key] : undefined;

    out.push(sentence(`${captioned ?? inline(key)}: ${value}`));
  }

  return out;
}

const displayName = (name: string, id: string): string => inline(name) || inline(id);

/** The line of a node: its name and type, then what is said of it. */
function nodeLine(node: SchemaNode, labels: MarkdownLabels): string {
  const head = `- **${displayName(node.name, node.id)}** (${inline(node.type)})`;

  return describedLine(head, node, labels);
}

/** A note has no type to name. */
function noteLine(node: SchemaNode, labels: MarkdownLabels): string {
  return describedLine(`- **${displayName(node.name, node.id)}**`, node, labels);
}

function describedLine(head: string, node: SchemaNode, labels: MarkdownLabels): string {
  const def = getNodeType(node.type);
  const description = inline(node.description ?? '');
  const props = propSentences(node.props, def.fields, labels);

  if (description) {
    return `${head} — ${[sentence(description), ...props].join(' ')}`;
  }

  if (props.length > 0) {
    return `${head}. ${props.join(' ')}`;
  }

  return head;
}

function edgeLine(
  edge: SchemaEdge,
  names: ReadonlyMap<string, string>,
  labels: MarkdownLabels,
): string {
  const def = getEdgeType(edge.type);
  const nodeName = (id: string): string => names.get(id) ?? inline(id);
  const arrow = edgeArrow(edge.type);
  const name = inline(edge.name ?? '');
  const description = inline(edge.description ?? '');
  const props = propSentences(edge.props, def.fields, labels);
  const head = `- ${nodeName(edge.from.node)} ${arrow} ${nodeName(edge.to.node)}, ${inline(def.label)}`;
  const first = name ? `${head}: ${sentence(name)}` : `${head}.`;

  const sentences = description ? [first, sentence(description)] : [first];

  return [...sentences, ...props].join(' ');
}

function section(heading: string, lines: readonly string[]): string[] {
  return lines.length === 0 ? [] : [`## ${heading}`, ...lines];
}

/** Blocks separated by a blank line, one trailing newline, no trailing spaces. */
function join(blocks: readonly (readonly string[])[]): string {
  return `${blocks
    .filter((b) => b.length > 0)
    .map((b) => b.join('\n'))
    .join('\n\n')}\n`;
}

/**
 * Markdown spec of one schema: title, nodes, edges, contracts, notes. Empty sections are skipped; without
 * `contracts`, or when no edge of the schema has any, the text is the same as before the contracts existed.
 */
export function exportSchemaMarkdown(
  schema: SchemaFile,
  labels: MarkdownLabels,
  contracts?: ContractsExport,
): string {
  if (
    contracts !== undefined &&
    (contracts.doc === undefined || contracts.renderer === undefined)
  ) {
    throw new Error('exportSchemaMarkdown: contracts need both the document and the renderer');
  }

  const names = new Map(schema.nodes.map((n) => [n.id, displayName(n.name, n.id)] as const));
  const isNote = (n: SchemaNode): boolean => !getNodeType(n.type).semantic;
  const nodes = schema.nodes.filter((node) => !isNote(node)).map((node) => nodeLine(node, labels));
  const edges = schema.edges.map((e) => edgeLine(e, names, labels));
  const notes = schema.nodes.filter(isNote).map((node) => noteLine(node, labels));

  return join([
    [`# ${displayName(schema.name, schema.id)}`],
    section(labels.nodes, nodes),
    section(labels.edges, edges),
    ...(contracts?.renderer.render(schema, contracts.doc, names) ?? []),
    section(labels.notes, notes),
  ]);
}

/** The file name of the schema without folder and extension: `schemas/system-overview.json` -> `system-overview`. */
export function schemaFileStem(entry: Pick<ProjectSchemaEntry, 'file'>): string {
  const base = entry.file.split(/[\\/]/).pop() ?? entry.file;
  const dot = base.lastIndexOf('.');

  return dot > 0 ? base.slice(0, dot) : base;
}

/** `schemas/system-overview.json` -> `system-overview.md`. */
export function schemaMarkdownFileName(entry: Pick<ProjectSchemaEntry, 'file'>): string {
  return `${schemaFileStem(entry)}.md`;
}

/**
 * Markdown index of a project: its title and the schemas in manifest order, linked to their spec files.
 * `fileNameOf` gives the name a spec was written under, when it is not the one of the schema file.
 */
export function exportProjectIndexMarkdown(
  project: ProjectFile,
  labels: MarkdownLabels,
  fileNameOf: (entry: ProjectSchemaEntry) => string = schemaMarkdownFileName,
): string {
  const items = project.schemas.map((entry) => {
    const fileName = fileNameOf(entry);
    const text = inline(entry.name) || inline(fileName);
    const target = encodeURIComponent(fileName).replace(/\(/g, '%28').replace(/\)/g, '%29');

    return `- [${text}](${target})`;
  });

  return join([[`# ${displayName(project.name, project.id)}`], section(labels.schemas, items)]);
}
