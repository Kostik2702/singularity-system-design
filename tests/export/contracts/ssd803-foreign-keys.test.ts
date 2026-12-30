// @vitest-environment node
// SSD-803: a key of an error row (or of the first WebSocket message) that the form does not know changes nothing in
// the Markdown export. Expected rows are written by hand from FR-1…FR-6 and scenarios S-2…S-8, S-12…S-14; "as without
// the key" is the export of the same contract with the key removed from the input.
import { beforeAll, describe, expect, it } from 'vitest';
import type { MarkdownLabels } from '@/common/types/export/export-markdown';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { createContractsMarkdown } from '@/export/contracts';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import { exportSchemaMarkdown } from '@/export/markdown';
import { runExport } from '@/features/export/export-files';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';

type Raw = Record<string, unknown>;

const LABELS: MarkdownLabels = {
  nodes: 'Узлы',
  edges: 'Связи',
  notes: 'Заметки',
  schemas: 'Схемы',
  fields: {},
};

function node(id: string, type: string, name: string) {
  return { id, type, name };
}

function createEdge(id: string, type: string, from: string, to: string) {
  return {
    id,
    type,
    from: { node: from },
    to: { node: to },
  };
}

/** svc -e1- api (no queue), svc -q1-> queue -q2-> bill. */
const PARTS: Pick<SchemaFile, 'nodes' | 'edges' | 'layout'> = {
  nodes: [
    node('svc', 'service', 'Orders'),
    node('api', 'service', 'Store'),
    node('q', 'queue', 'Events'),
    node('bill', 'service', 'Billing'),
  ],
  edges: [
    createEdge('e1', 'http', 'svc', 'api'),
    createEdge('q1', 'async', 'svc', 'q'),
    createEdge('q2', 'async', 'q', 'bill'),
  ],
  layout: {
    nodes: {
      svc: { x: 0, y: 0 },
      api: { x: 200, y: 0 },
      q: { x: 0, y: 200 },
      bill: { x: 200, y: 200 },
    },
    edges: {},
  },
};

function spec(edges: Record<string, Raw[]>): string {
  const schema = blankSchema({ name: 'Склад', ...PARTS });
  const doc = { formatVersion: 1, schemaId: schema.id, edges } as unknown as ContractsFile;

  return exportSchemaMarkdown(schema, LABELS, {
    doc,
    renderer: createContractsMarkdown(RU_LABELS),
  });
}

function one(contract: Raw): string {
  return spec({ e1: [contract] });
}

/** The rows of the errors table of the text (every such table in turn), without the header. */
function errorRows(text: string, head = 'Код'): string[] {
  const lines = text.split('\n');

  return lines.flatMap((line, i) => {
    if (line !== `| ${head} | Описание |`) {
      return [];
    }

    const rest = lines.slice(i + 2);
    const end = rest.findIndex((textLine) => !textLine.startsWith('|'));

    return rest.slice(0, end < 0 ? undefined : end);
  });
}

const BASES: Record<string, Raw> = {
  data: { id: 'c', form: 'data', operation: 'read', object: 'users' },
  async: { id: 'c', form: 'async', name: 'Created', channel: 'orders', direction: 'forward' },
  websocket: { id: 'c', form: 'websocket', message: { name: 'ping', direction: 'forward' } },
  generic: { id: 'c', form: 'generic', operation: 'resize' },
};
const GRPC: Raw = { id: 'c', form: 'grpc', service: 'S', method: 'M', call: 'unary' };
const VALUES: unknown[] = [404, '404', null, { a: 1 }, [{ a: 1 }, 'NOT_FOUND'], true];
const MATRIX = Object.keys(BASES).flatMap((form) => VALUES.map((value) => ({ form, value })));
const ROW: Raw = { id: 'e1', description: 'нет' };

describe('SSD-803 S-2: a foreign status of any value leaves the export of a schema as it is', () => {
  it.each(MATRIX)('$form, status $value', ({ form, value }) => {
    const text = one({ ...BASES[form], errors: [{ ...ROW, status: value }] });

    expect(errorRows(text)).toEqual(['|  | нет |']);
    expect(text).toBe(one({ ...BASES[form], errors: [ROW] }));
  });
});

describe('SSD-803 AC-1: the export of the whole project, the contract in a schema that is not open', () => {
  beforeAll(() => initI18n('ru'));

  async function exportProject(contract: Raw) {
    const storage = new MemoryStorage();
    let project = unwrap(await createProject(storage, { root: '/p', name: 'Shop' }));
    const schemas: SchemaFile[] = [];

    for (const name of ['Orders', 'Store']) {
      const added = unwrap(await createSchema({ adapter: storage, project }, name));
      const schema: SchemaFile = {
        ...added.schema,
        ...PARTS,
        edges: PARTS.edges.map((edge) => (edge.id === 'e1' ? { ...edge, contractCount: 1 } : edge)),
      };

      project = unwrap(await saveSchema({ adapter: storage, project: added.project }, schema));
      schemas.push(schema);
    }

    const paths = project.manifest.schemas.map(
      (entry) => `${project.dir}/${contractsFileOf(entry.file)}`,
    );
    const texts = schemas.map((schema) =>
      JSON.stringify({ formatVersion: 1, schemaId: schema.id, edges: { e1: [contract] } }),
    );

    for (const [i, path] of paths.entries()) {
      storage.putFile(path, texts[i]!);
    }

    const written = await runExport({
      storage,
      project,
      schema: schemas[0]!,
      scope: 'wholeProject',
      format: 'markdown',
      folder: '/out',
      labels: LABELS,
      renderer: { png: async () => new Uint8Array(), svg: async () => '' },
      readContracts: async () => ({ ok: true, value: JSON.parse(texts[0]!) as ContractsFile }),
    });

    for (const [i, path] of paths.entries()) {
      expect(await storage.readText(path)).toBe(texts[i]);
    }

    expect(written).toHaveLength(3);
    expect(written[2]).toBe('/out/index.md');

    return Promise.all(written.map((path) => storage.readText(path)));
  }

  it.each(MATRIX)('$form, status $value', async ({ form, value }) => {
    const out = await exportProject({ ...BASES[form], errors: [{ ...ROW, status: value }] });

    expect(errorRows(out[0]!)).toEqual(['|  | нет |']);
    expect(errorRows(out[1]!)).toEqual(['|  | нет |']);
    const plain = await exportProject({ ...BASES[form], errors: [ROW] });

    // the ids of the schemas are not in the texts, so the two projects are comparable
    expect(out.slice(0, 2)).toEqual(plain.slice(0, 2));
  });
});

describe('SSD-803: the own key of the form', () => {
  it('S-3: the code of Generic is printed next to a foreign status', () => {
    const row = { id: 'e1', code: 'E_SIZE', status: '404', description: 'велик' };
    const text = one({ ...BASES['generic'], errors: [row] });

    expect(errorRows(text)).toEqual(['| E\\_SIZE | велик |']);
    expect(text).not.toContain('404');
  });

  it.each(['', '  '])('S-4: a blank code "%s" of Data is not replaced by the status', (code) => {
    const row = { ...ROW, code, status: '404' };

    expect(errorRows(one({ ...BASES['data'], errors: [row] }))).toEqual(['|  | нет |']);
  });

  it.each([[5], ['5'], [''], [{ a: 1 }], [null], [[{ a: 1 }]], [true]])(
    'S-5: gRPC prints its status, not the foreign code %j',
    (code) => {
      const row = { id: 'e1', status: 'ABORTED', description: 'сбой' };
      const text = one({ ...GRPC, errors: [{ ...row, code }] });

      expect(errorRows(text, 'Статус')).toEqual(['| ABORTED | сбой |']);
      expect(errorRows(text, 'Код')).toEqual([]);
      expect(text).toBe(one({ ...GRPC, errors: [row] }));
    },
  );

  it('S-5 edge: a blank status of gRPC is not replaced by the foreign code', () => {
    const row = { id: 'e1', status: '', code: '5', description: 'сбой' };

    expect(errorRows(one({ ...GRPC, errors: [row] }), 'Статус')).toEqual(['|  | сбой |']);
  });
});

describe('SSD-803: which rows are listed', () => {
  it('S-6: only a foreign status: no caption and no table', () => {
    const text = one({ ...BASES['async'], errors: [{ id: 'e1', status: 404 }] });

    expect(text).not.toContain('**Ошибки**');
    expect(errorRows(text)).toEqual([]);
    // control: the same query finds the caption when there is something to list
    expect(one({ ...BASES['async'], errors: [ROW] })).toContain('**Ошибки**');
  });

  it('S-6: next to a row with a code only that row is listed', () => {
    const errors = [
      { id: 'e1', status: 404 },
      { id: 'e2', code: 'DLQ' },
    ];

    expect(errorRows(one({ ...BASES['async'], errors }))).toEqual(['| DLQ |  |']);
  });

  it('S-7: two rows of one id are listed in order, each with its own code', () => {
    const errors = [
      { id: 'e', status: 404, description: 'первая' },
      { id: 'e', code: 'E2', description: 'вторая' },
    ];

    expect(errorRows(one({ ...BASES['data'], errors }))).toEqual([
      '|  | первая |',
      '| E2 | вторая |',
    ]);
  });
});

describe('SSD-803: the message of a queue', () => {
  const message = (id: string, row: Raw): Raw => ({
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    errors: [row],
  });
  const CONFLICT = 'то же имя и канал, другое содержимое';
  const ROW_DLQ: Raw = { id: 'e1', description: 'в DLQ' };
  const FOREIGN: Raw = { ...ROW_DLQ, status: 404 };
  const read = (left: Raw, right: Raw) => {
    const text = spec({ q1: [message('m1', left)], q2: [message('m2', right)] });

    return {
      text,
      anchors: [...text.matchAll(/^#### <a id="([^"]+)">/gm)].map((match) => match[1]),
      links: [...text.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1]),
    };
  };

  it('S-8: equal copies are described once, without a conflict, and both edges link to it', () => {
    const { text, anchors, links } = read(FOREIGN, FOREIGN);

    expect(anchors).toHaveLength(1);
    expect(text).not.toContain(CONFLICT);
    expect(errorRows(text)).toEqual(['|  | в DLQ |']);
    expect(links.filter((link) => link === anchors[0])).toHaveLength(2);
  });

  it.each(VALUES.map((value) => [value]))(
    'S-14: a foreign status %j in one copy only stays a difference of the copies',
    (status) => {
      for (const [first, second] of [
        [{ ...ROW_DLQ, status }, ROW_DLQ],
        [ROW_DLQ, { ...ROW_DLQ, status }],
      ] as const) {
        const { text, anchors } = read(first, second);

        expect(new Set(anchors).size).toBe(2);
        expect(text).toContain(CONFLICT);
        expect(errorRows(text)).toEqual(['|  | в DLQ |', '|  | в DLQ |']);
      }
    },
  );
});

describe('SSD-803 S-13: `when` of the first message of WebSocket', () => {
  const webSocket = (extra: Raw) =>
    one({
      id: 'c',
      form: 'websocket',
      message: { name: 'ping', direction: 'forward', ...extra },
      replies: [{ id: 'r', name: 'pong', direction: 'backward', when: 'сразу' }],
    });

  it.each([[5], [null], [{ a: 1 }], ['потом'], [[{ a: 1 }]], [true]])('when %j', (when) => {
    const text = webSocket({ when });

    expect(text).toBe(webSocket({}));
    expect(text.split('**Когда приходит**\n\nсразу\n')).toHaveLength(2);
    expect(text.match(/Когда приходит/g)).toHaveLength(1);
  });
});

it('SSD-803 S-12: errors of all forms with their own keys are printed as before', () => {
  const own = { id: 'e1', code: 'E1', description: 'd' };

  for (const base of Object.values(BASES)) {
    expect(errorRows(one({ ...base, errors: [own] }))).toEqual(['| E1 | d |']);
  }

  const grpc = one({ ...GRPC, errors: [{ id: 'e1', status: 'NOT_FOUND', description: 'd' }] });

  expect(errorRows(grpc, 'Статус')).toEqual(['| NOT\\_FOUND | d |']);
});
