// @vitest-environment node
// П1 «круг прочитать → записать байт в байт» (docs/test-plan.md §5, «Формат и модель»).
// Эталоны в tests/fixtures/format/good написаны руками по docs/concept-and-poc-plan.md §6.
import { describe, expect, it } from 'vitest';
import {
  parseProjectFile,
  parseSchemaFile,
  serializeProject,
  serializeSchema,
} from '../../src/storage/serialization';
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

describe('П1: эталоны на месте', () => {
  it('каталог good совпадает со списком и не пуст', () => {
    expect([...GOOD_SCHEMAS, ...GOOD_PROJECTS].length).toBeGreaterThanOrEqual(10);
    expect(listDir('good')).toEqual([...GOOD_SCHEMAS, ...GOOD_PROJECTS].sort());
  });
});

describe('П1: файл схемы проходит круг байт в байт', () => {
  it.each(GOOD_SCHEMAS)('%s: serialize(parse(text)) === text', (name) => {
    const text = readFixture('good', name);

    expect(text.length).toBeGreaterThan(0);
    expect(serializeSchema(mustParseSchema(text))).toBe(text);
  });

  it.each(GOOD_SCHEMAS)('%s: второй круг даёт те же байты', (name) => {
    const text = readFixture('good', name);
    const once = serializeSchema(mustParseSchema(text));
    const twice = serializeSchema(mustParseSchema(once));

    expect(twice).toBe(once);
    expect(twice).toBe(text);
  });
});

describe('П1: project.json проходит круг байт в байт', () => {
  it.each(GOOD_PROJECTS)('%s: serialize(parse(text)) === text', (name) => {
    const text = readFixture('good', name);

    expect(text.length).toBeGreaterThan(0);
    expect(serializeProject(mustParseProject(text))).toBe(text);
  });
});

describe('П1: каноническая раскладка записи (§6 + doc-комментарий serializeSchema)', () => {
  const canonical = readFixture('good', 'chat-overview.schema.json');

  it('2 пробела, LF, ровно один перевод строки в конце, без CR и BOM', () => {
    const out = serializeSchema(mustParseSchema(canonical));

    expect(out.startsWith('{\n  "formatVersion": 1,\n  "id": "sch_8fk2m1",\n')).toBe(true);
    expect(out.endsWith('\n  }\n}\n')).toBe(true);
    expect(out.endsWith('\n\n')).toBe(false);
    expect(out).not.toContain('\r');
    expect(out.charCodeAt(0)).not.toBe(0xfeff);
  });

  it('порядок ключей по §6: схема, узел, связь, конец связи, раскладка', () => {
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

  it('целочисленные id ("9", "10", "2") идут в раскладке в порядке массива, а не по возрастанию', () => {
    const text = readFixture('good', 'numeric-ids.schema.json');
    const out = serializeSchema(mustParseSchema(text));
    const layout = out.slice(out.indexOf('"layout"'));

    expect(layout.indexOf('"9"')).toBeLessThan(layout.indexOf('"10"'));
    expect(layout.indexOf('"10"')).toBeLessThan(layout.indexOf('"2"'));
    expect(out).toBe(text);
  });
});

describe('П1: неканоническая раскладка на входе приводится к канонической', () => {
  const canonical = readFixture('good', 'chat-full.schema.json');
  const value: unknown = JSON.parse(canonical);

  const variants: Record<string, string> = {
    'отступ 4 и нет перевода строки в конце': JSON.stringify(value, null, 4),
    'в одну строку': JSON.stringify(value),
    'отступ табуляцией и CRLF': JSON.stringify(value, null, '\t').replaceAll('\n', '\r\n') + '\r\n',
    'ключи в обратном порядке': JSON.stringify(reverseKeys(value), null, 2) + '\n',
    'лишние пустые строки в конце': canonical + '\n\n',
  };

  it.each(Object.entries(variants))('%s', (_label, input) => {
    expect(input).not.toBe(canonical);
    const out = serializeSchema(mustParseSchema(input));

    expect(out).toBe(canonical);
    expect(out).not.toBe(input);
  });
});

describe('П1: ведущий BOM', () => {
  it('срезается при чтении схемы и не пишется обратно', () => {
    const text = readFixture('good', 'chat-overview.schema.json');
    const withBom = '﻿' + text;
    const result = parseSchemaFile(withBom);

    expect(result.ok).toBe(true);
    const out = serializeSchema(mustParseSchema(withBom));

    expect(out).toBe(text);
    expect(out.charCodeAt(0)).toBe('{'.charCodeAt(0));
  });

  it('срезается при чтении project.json', () => {
    const text = readFixture('good', 'chat-app.project.json');

    expect(parseProjectFile('﻿' + text).ok).toBe(true);
    expect(serializeProject(mustParseProject('﻿' + text))).toBe(text);
  });

  it('BOM не в начале файла остаётся ошибкой разбора, а не молча срезается', () => {
    const text = readFixture('good', 'chat-overview.schema.json');

    expect(parseSchemaFile(' ﻿' + text).ok).toBe(false);
  });
});
