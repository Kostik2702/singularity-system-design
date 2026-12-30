// @vitest-environment node
// П4 «отклоняются с понятной ошибкой: битый JSON, нет обязательного поля, повтор id, связь на
// несуществующий узел, версия новее поддерживаемой» (docs/test-plan.md §5).
import { describe, expect, it } from 'vitest';
import type { FormatErrorCode } from '@/common/types/storage/format-error';
import { SCHEMA_FORMAT_VERSION } from '@/model';
import { parseProjectFile, parseSchemaFile } from '@/storage/serialization';
import { appErrors, kindOf, listDir, readFixture } from './support';

interface Expectation {
  file: string;
  /** Допустимые коды; несколько — когда спецификация не различает случаи. */
  codes: FormatErrorCode[];
  /** Место в файле в нотации `nodes[1].name` из doc-комментария FormatError.path. */
  path?: string;
  /** Подстроки, которые сообщение обязано назвать (поле, id, версию). */
  mentions: string[];
}

const MISSING_OR_SHAPE: FormatErrorCode[] = ['invalid_shape', 'missing_version'];

const BAD: Expectation[] = [
  // нет обязательного поля / неверная форма
  { file: 'not-object.schema.json', codes: ['invalid_shape'], mentions: [] },
  {
    file: 'missing-format-version.schema.json',
    codes: MISSING_OR_SHAPE,
    path: 'formatVersion',
    mentions: ['formatVersion'],
  },
  {
    file: 'format-version-string.schema.json',
    codes: MISSING_OR_SHAPE,
    path: 'formatVersion',
    mentions: ['formatVersion'],
  },
  { file: 'missing-id.schema.json', codes: ['invalid_shape'], path: 'id', mentions: ['id'] },
  {
    file: 'missing-nodes.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes',
    mentions: ['nodes'],
  },
  {
    file: 'missing-layout.schema.json',
    codes: ['invalid_shape'],
    path: 'layout',
    mentions: ['layout'],
  },
  {
    file: 'nodes-not-array.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes',
    mentions: ['nodes'],
  },
  {
    file: 'node-missing-id.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes[1].id',
    mentions: ['nodes[1].id'],
  },
  {
    file: 'node-empty-id.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes[1].id',
    mentions: ['nodes[1].id'],
  },
  {
    file: 'node-missing-type.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes[0].type',
    mentions: ['nodes[0].type'],
  },
  {
    file: 'node-name-number.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes[0].name',
    mentions: ['nodes[0].name'],
  },
  {
    file: 'edge-missing-from.schema.json',
    codes: ['invalid_shape'],
    path: 'edges[0].from',
    mentions: ['edges[0].from'],
  },
  {
    file: 'edge-missing-type.schema.json',
    codes: ['invalid_shape'],
    path: 'edges[0].type',
    mentions: ['edges[0].type'],
  },
  {
    file: 'edge-end-without-node.schema.json',
    codes: ['invalid_shape'],
    path: 'edges[0].to.node',
    mentions: ['edges[0].to.node'],
  },
  {
    file: 'layout-coordinate-string.schema.json',
    codes: ['invalid_shape'],
    path: 'layout.nodes.n_ui.x',
    mentions: ['layout.nodes.n_ui.x'],
  },
  {
    file: 'layout-edge-without-waypoints.schema.json',
    codes: ['invalid_shape'],
    path: 'layout.edges.e_ws.waypoints',
    mentions: ['waypoints'],
  },
  // повтор id
  { file: 'duplicate-node-id.schema.json', codes: ['duplicate_id'], mentions: ['n_ui'] },
  { file: 'duplicate-edge-id.schema.json', codes: ['duplicate_id'], mentions: ['e_ws'] },
  // принцип 6: id уникальны в пределах проекта — узел и связь не делят один id
  { file: 'node-edge-id-collision.schema.json', codes: ['duplicate_id'], mentions: ['n_ui'] },
  // связь на несуществующий узел
  { file: 'dangling-edge-from.schema.json', codes: ['dangling_edge'], mentions: ['n_ghost'] },
  { file: 'dangling-edge-to.schema.json', codes: ['dangling_edge'], mentions: ['n_ghost'] },
  // решение лида 2026-12-06: ключ `__proto__` отклоняется, а не сохраняется
  {
    file: 'reserved-key-proto.schema.json',
    codes: ['reserved_key'],
    path: 'nodes[0].props.__proto__',
    mentions: ['__proto__'],
  },
  {
    file: 'reserved-key-proto.project.json',
    codes: ['reserved_key'],
    path: 'schemas[0].__proto__',
    mentions: ['__proto__'],
  },
  // решение владельца (SSD-190): id `constructor` и `prototype` зарезервированы наравне с `__proto__`
  {
    file: 'reserved-id-constructor.schema.json',
    codes: ['reserved_id'],
    path: 'nodes[0].id',
    mentions: ['constructor'],
  },
  {
    file: 'reserved-id-prototype.schema.json',
    codes: ['reserved_id'],
    path: 'edges[0].id',
    mentions: ['prototype'],
  },
  // версия новее: отдельный код и обе версии в сообщении
  {
    file: 'format-version-newer.schema.json',
    codes: ['newer_version'],
    mentions: [String(SCHEMA_FORMAT_VERSION + 1), String(SCHEMA_FORMAT_VERSION)],
  },
  // битый JSON
  { file: 'truncated.schema.txt', codes: ['invalid_json'], mentions: [] },
  { file: 'trailing-comma.schema.txt', codes: ['invalid_json'], mentions: [] },
  { file: 'empty.schema.txt', codes: ['invalid_json'], mentions: [] },
  // project.json
  { file: 'truncated.project.txt', codes: ['invalid_json'], mentions: [] },
  {
    file: 'missing-schemas.project.json',
    codes: ['invalid_shape'],
    path: 'schemas',
    mentions: ['schemas'],
  },
  {
    file: 'name-number.project.json',
    codes: ['invalid_shape'],
    path: 'name',
    mentions: ['name'],
  },
  {
    file: 'schema-entry-without-file.project.json',
    codes: ['invalid_shape'],
    path: 'schemas[0].file',
    mentions: ['schemas[0].file'],
  },
  {
    file: 'duplicate-schema-id.project.json',
    codes: ['duplicate_id'],
    mentions: ['sch_8fk2m1'],
  },
  {
    file: 'format-version-newer.project.json',
    codes: ['newer_version'],
    mentions: [String(SCHEMA_FORMAT_VERSION + 1), String(SCHEMA_FORMAT_VERSION)],
  },
];

describe('П4: заведомо плохие файлы отклоняются понятной ошибкой', () => {
  it('таблица ожиданий не пуста и покрывает все плохие файлы', () => {
    expect(BAD.length).toBeGreaterThanOrEqual(30);
    expect(BAD.map((badCase) => badCase.file).sort()).toEqual(listDir('bad'));
  });

  it.each(BAD)('$file', ({ file, codes, path, mentions }) => {
    const text = readFixture('bad', file);
    const kind = kindOf(file);
    const parse = kind === 'schema' ? parseSchemaFile : parseProjectFile;

    expect(() => parse(text)).not.toThrow();

    const errors = appErrors(kind, text);

    expect(errors.length).toBeGreaterThanOrEqual(1);

    for (const error of errors) {
      expect(typeof error.message).toBe('string');
      expect(error.message.trim().length).toBeGreaterThan(0);
    }

    const first = errors[0]!;

    expect(codes).toContain(first.code);

    for (const mention of mentions) {
      expect(errors.map((error) => `${error.path ?? ''} ${error.message}`).join('\n')).toContain(
        mention,
      );
    }

    if (path !== undefined) {
      expect(errors.map((error) => error.path)).toContain(path);
    }
  });
});

describe('П4: граница версии формата', () => {
  const doc = () =>
    JSON.parse(readFixture('good', 'chat-overview.schema.json')) as Record<string, unknown>;
  const withVersion = (value: unknown) => JSON.stringify({ ...doc(), formatVersion: value });

  it('текущая версия принимается', () => {
    expect(parseSchemaFile(withVersion(SCHEMA_FORMAT_VERSION)).ok).toBe(true);
  });

  it.each([SCHEMA_FORMAT_VERSION + 1, SCHEMA_FORMAT_VERSION + 2, 99, 1000000])(
    'версия %s новее поддерживаемой: код newer_version',
    (value) => {
      const errors = appErrors('schema', withVersion(value));

      expect(errors.map((error) => error.code)).toContain('newer_version');
      expect(errors.map((error) => error.message).join('\n')).toContain(String(value));
    },
  );

  it.each([0, -1, 1.5, '1', null, true, [], {}])('недопустимая версия %j отклонена', (value) => {
    const errors = appErrors('schema', withVersion(value));

    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(errors.map((error) => error.code)).not.toContain('newer_version');
  });

  it('то же для project.json', () => {
    const project = JSON.parse(readFixture('good', 'chat-app.project.json')) as Record<
      string,
      unknown
    >;

    expect(parseProjectFile(JSON.stringify({ ...project, formatVersion: 1 })).ok).toBe(true);
    const newer = appErrors('project', JSON.stringify({ ...project, formatVersion: 2 }));

    expect(newer.map((error) => error.code)).toContain('newer_version');
    expect(
      appErrors('project', JSON.stringify({ ...project, formatVersion: 0 })).length,
    ).toBeGreaterThan(0);
  });
});

describe('П4: странный текст на входе не бросает исключение, а отклоняется', () => {
  const inputs: [string, string][] = [
    ['пустая строка', ''],
    ['только пробелы', '  \n\t '],
    ['null', 'null'],
    ['число', '123'],
    ['строка', '"text"'],
    ['пустой массив', '[]'],
    ['пустой объект', '{}'],
    ['одиночный BOM', '﻿'],
    ['BOM и мусор', '﻿{'],
    ['два документа подряд', '{} {}'],
    ['NaN вместо числа', '{"formatVersion": NaN}'],
  ];

  it.each(inputs)('%s: схема', (_label, text) => {
    expect(() => parseSchemaFile(text)).not.toThrow();
    const errors = appErrors('schema', text);

    expect(errors.length).toBeGreaterThanOrEqual(1);

    for (const error of errors) {
      expect(error.message.trim()).not.toBe('');
    }
  });

  it.each(inputs)('%s: проект', (_label, text) => {
    expect(() => parseProjectFile(text)).not.toThrow();
    expect(appErrors('project', text).length).toBeGreaterThanOrEqual(1);
  });

  it('файл схемы, поданный как project.json, и наоборот, отклоняется', () => {
    expect(
      appErrors('project', readFixture('good', 'chat-overview.schema.json')).length,
    ).toBeGreaterThan(0);
    expect(
      appErrors('schema', readFixture('good', 'chat-app.project.json')).length,
    ).toBeGreaterThan(0);
  });
});

describe('П4: отклонение не зависит от места дефекта в большом файле', () => {
  const big = () =>
    JSON.parse(readFixture('good', 'chat-full.schema.json')) as {
      nodes: { id: string }[];
      edges: { from: { node: string }; to: { node: string }; id: string }[];
    };

  it('повтор id у последнего из восьми узлов', () => {
    const doc = big();

    doc.nodes[7]!.id = doc.nodes[0]!.id;
    const errors = appErrors('schema', JSON.stringify(doc));

    expect(errors.map((error) => error.code)).toContain('duplicate_id');
  });

  it('связь на несуществующий узел среди шести связей', () => {
    const doc = big();

    doc.edges[4]!.to.node = 'n_nowhere';
    const errors = appErrors('schema', JSON.stringify(doc));

    expect(errors.map((error) => error.code)).toContain('dangling_edge');
    expect(errors.map((error) => error.message).join('\n')).toContain('n_nowhere');
  });

  it('связь, чей конец указывает на id другой связи, а не узла', () => {
    const doc = big();

    doc.edges[0]!.to.node = 'e_ws';
    expect(appErrors('schema', JSON.stringify(doc)).map((error) => error.code)).toContain(
      'dangling_edge',
    );
  });
});
