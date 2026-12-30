// @vitest-environment node
// read and write gives the same bytes; the references in tests/fixtures/format/good are written by hand
import { describe, expect, it } from 'vitest';
import {
  parseProjectFile,
  parseSchemaFile,
  serializeProject,
  serializeSchema,
} from '@/storage/serialization';
import {
  at,
  GOOD_PROJECTS,
  GOOD_SCHEMAS,
  listDir,
  mustParseProject,
  mustParseSchema,
  readFixture,
  reverseKeys,
} from './support';

describe('the reference files are in place', () => {
  it('the good folder matches the list and is not empty', () => {
    expect([...GOOD_SCHEMAS, ...GOOD_PROJECTS].length).toBeGreaterThanOrEqual(10);
    expect(listDir('good')).toEqual([...GOOD_SCHEMAS, ...GOOD_PROJECTS].sort());
  });
});

describe('a schema file passes the round trip byte for byte', () => {
  it.each(GOOD_SCHEMAS)('%s: serialize(parse(text)) === text', (name) => {
    const text = readFixture('good', name);

    expect(text.length).toBeGreaterThan(0);
    expect(serializeSchema(mustParseSchema(text))).toBe(text);
  });

  it.each(GOOD_SCHEMAS)('%s: a second round trip gives the same bytes', (name) => {
    const text = readFixture('good', name);
    const once = serializeSchema(mustParseSchema(text));
    const twice = serializeSchema(mustParseSchema(once));

    expect(twice).toBe(once);
    expect(twice).toBe(text);
  });
});

describe('project.json passes the round trip byte for byte', () => {
  it.each(GOOD_PROJECTS)('%s: serialize(parse(text)) === text', (name) => {
    const text = readFixture('good', name);

    expect(text.length).toBeGreaterThan(0);
    expect(serializeProject(mustParseProject(text))).toBe(text);
  });
});

describe('canonical write layout', () => {
  const canonical = readFixture('good', 'chat-overview.schema.json');

  it('2 spaces, LF, exactly one newline at the end, no CR or BOM', () => {
    const out = serializeSchema(mustParseSchema(canonical));

    expect(out.startsWith('{\n  "formatVersion": 1,\n  "id": "sch_8fk2m1",\n')).toBe(true);
    expect(out.endsWith('\n  }\n}\n')).toBe(true);
    expect(out.endsWith('\n\n')).toBe(false);
    expect(out).not.toContain('\r');
    expect(out.charCodeAt(0)).not.toBe(0xfeff);
  });

  it('specified key order: schema, node, edge, edge end, layout', () => {
    const out: unknown = JSON.parse(serializeSchema(mustParseSchema(canonical)));
    const keys = (dotted?: string) => Object.keys((dotted ? at(out, dotted) : out) as object);

    expect(keys()).toEqual(['formatVersion', 'id', 'kind', 'name', 'nodes', 'edges', 'layout']);
    expect(keys('nodes.0')).toEqual(['id', 'type', 'name']);
    expect(keys('nodes.1')).toEqual(['id', 'type', 'name', 'description', 'props']);
    expect(keys('edges.0')).toEqual(['id', 'type', 'from', 'to', 'name']);
    expect(keys('edges.0.from')).toEqual(['node']);
    expect(keys('layout')).toEqual(['nodes', 'edges']);
    expect(keys('layout.nodes')).toEqual(['n_ui', 'n_srv']);
    expect(keys('layout.nodes.n_ui')).toEqual(['x', 'y']);
    expect(keys('layout.edges.e_ws')).toEqual(['waypoints']);
  });

  it('integer ids ("9", "10", "2") go into the layout in array order, not ascending', () => {
    const text = readFixture('good', 'numeric-ids.schema.json');
    const out = serializeSchema(mustParseSchema(text));
    const layout = out.slice(out.indexOf('"layout"'));

    expect(layout.indexOf('"9"')).toBeLessThan(layout.indexOf('"10"'));
    expect(layout.indexOf('"10"')).toBeLessThan(layout.indexOf('"2"'));
    expect(out).toBe(text);
  });
});

describe('a non-canonical input layout is brought to the canonical one', () => {
  const canonical = readFixture('good', 'chat-full.schema.json');
  const value: unknown = JSON.parse(canonical);

  const variants: Record<string, string> = {
    'an indent of 4 and no newline at the end': JSON.stringify(value, null, 4),
    'all on one line': JSON.stringify(value),
    'a tab indent and CRLF': `${JSON.stringify(value, null, '\t').replaceAll('\n', '\r\n')}\r\n`,
    'keys in reverse order': `${JSON.stringify(reverseKeys(value), null, 2)}\n`,
    'extra blank lines at the end': `${canonical}\n\n`,
  };

  it.each(Object.entries(variants))('%s', (_label, input) => {
    expect(input).not.toBe(canonical);
    const out = serializeSchema(mustParseSchema(input));

    expect(out).toBe(canonical);
    expect(out).not.toBe(input);
  });
});

describe('a leading BOM', () => {
  it('is stripped when a schema is read and is not written back', () => {
    const text = readFixture('good', 'chat-overview.schema.json');
    const withBom = `\uFEFF${text}`;
    const result = parseSchemaFile(withBom);

    expect(result.ok).toBe(true);
    const out = serializeSchema(mustParseSchema(withBom));

    expect(out).toBe(text);
    expect(out.charCodeAt(0)).toBe('{'.charCodeAt(0));
  });

  it('is stripped when project.json is read', () => {
    const text = readFixture('good', 'chat-app.project.json');

    expect(parseProjectFile(`\uFEFF${text}`).ok).toBe(true);
    expect(serializeProject(mustParseProject(`\uFEFF${text}`))).toBe(text);
  });

  it('a BOM not at the start of the file stays a parse error instead of being silently stripped', () => {
    const text = readFixture('good', 'chat-overview.schema.json');

    expect(parseSchemaFile(` \uFEFF${text}`).ok).toBe(false);
  });
});
