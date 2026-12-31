// A row nobody filled in is hidden from the detail and the export but stays in the form and the file.
// The test decides on its own which rows are filled, without any product function.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { DetailItem } from '@/common/types/features/contracts/detail-model';
import { useEditor } from '@/editor';
import { createContractsMarkdown } from '@/export/contracts';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import { exportSchemaMarkdown } from '@/export/markdown';
import {
  DEFAULT_PROJECTS_ROOT,
  makePlatform,
  SETTINGS_PATH,
} from '@/features/app-context/test-support';
import { detailSections } from '@/features/contracts/detail/detail-model';
import { createEdge, mount, newStore, rowButton } from '@/features/contracts/test-support';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { unwrap } from '@/storage/testing/results';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { seededRandom } from '@/model/fixtures-random';
import { createNode } from '@/model/fixtures-graph';

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  function Canvas() {
    const select = useEditor((state) => state.select);

    return (
      <button data-testid="pick-e1" onClick={() => select({ nodes: [], edges: ['e1'] })}>
        e1
      </button>
    );
  }

  return { ...original, Canvas };
});

type Form = 'grpc' | 'websocket' | 'async' | 'data' | 'generic';
type ResponseForm = Form | 'http';

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const BASES: Record<Form | 'http', RawRecord> = {
  http: { id: 'c1', form: 'http', method: 'GET', path: '/x' },
  grpc: { id: 'c1', form: 'grpc', service: 'S', method: 'M', call: 'unary' },
  websocket: { id: 'c1', form: 'websocket', message: { name: 'sub', direction: 'forward' } },
  async: { id: 'c1', form: 'async', name: 'Paid', channel: 'o', direction: 'forward' },
  data: { id: 'c1', form: 'data', operation: 'read', object: 'users' },
  generic: { id: 'c1', form: 'generic', operation: 'resize' },
};
const FORMS: Form[] = ['grpc', 'websocket', 'async', 'data', 'generic'];

function keyOf(form: Form) {
  return form === 'grpc' ? 'status' : 'code';
}

/** The file requires a gRPC status, so an unset one is an empty string */
function codeField(form: Form, code?: string) {
  if (code !== undefined) {
    return { [keyOf(form)]: code };
  }

  if (form === 'grpc') {
    return { status: '' };
  }

  return {};
}

interface RowTexts {
  code?: string;
  description?: string;
}

function createRow(form: Form, id: string, { code, description }: RowTexts = {}): RawRecord {
  const row: RawRecord = { id, ...codeField(form, code) };

  if (description !== undefined) {
    row['description'] = description;
  }

  return row;
}

async function openDetail(contract: RawRecord) {
  const user = userEvent.setup();
  const store = newStore(
    [createNode('n1', 'client', 'Web'), createNode('n2', 'service', 'API')],
    [createEdge({ id: 'e1', type: 'http', from: 'n1', to: 'n2' })],
    { e1: [contract as unknown as Contract] },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' }, { language: 'ru' });
  await user.click(rowButton(await screen.findByTestId('contract-row')));

  return { user, store, detail: await screen.findByTestId('contract-detail') };
}

function sectionOf(detail: HTMLElement, key: string) {
  return detail.querySelector<HTMLElement>(`[data-section="${key}"]`);
}

function errorCells(detail: HTMLElement): string[][] {
  return [...(sectionOf(detail, 'errors')?.querySelectorAll('tbody tr') ?? [])].map((row) =>
    [...row.children].map((cell) => cell.textContent ?? ''),
  );
}

function cardTexts(detail: HTMLElement, key: string): string[][] {
  return [...(sectionOf(detail, key)?.children ?? [])]
    .slice(1)
    .map((card) =>
      [...card.firstElementChild!.children]
        .map((element) => element.textContent ?? '')
        .filter((text) => text !== ''),
    );
}

function headings(detail: HTMLElement) {
  return [...detail.querySelectorAll('[data-section] > h3')].map((element) => element.textContent);
}

function spec(contract: RawRecord): string {
  const schema = blankSchema({
    name: 'S',
    nodes: [createNode('n1', 'client', 'Web'), createNode('n2', 'service', 'API')],
    edges: [createEdge({ id: 'e1', type: 'http', from: 'n1', to: 'n2' })],
    layout: { nodes: { n1: { x: 0, y: 0 }, n2: { x: 200, y: 0 } }, edges: {} },
  });
  const doc = { formatVersion: 1, schemaId: schema.id, edges: { e1: [contract] } };

  return exportSchemaMarkdown(
    schema,
    { nodes: 'N', edges: 'E', notes: 'Z', schemas: 'S', fields: {} },
    {
      doc: doc as unknown as ContractsFile,
      renderer: createContractsMarkdown(RU_LABELS),
    },
  );
}

describe('an empty error row is not visible in the detail', () => {
  it.each(FORMS)('%s', async (form) => {
    const { detail } = await openDetail({
      ...BASES[form],
      errors: [
        createRow(form, 'e1', { code: 'A1', description: 'один' }),
        createRow(form, 'e2'),
        createRow(form, 'e3', { code: 'B2', description: 'два' }),
        createRow(form, 'e4', { code: '  ', description: ' \n ' }),
      ],
    });

    expect(errorCells(detail)).toEqual([
      ['A1', 'один'],
      ['B2', 'два'],
    ]);
    expect(sectionOf(detail, 'errors')!.querySelector('h3')!.textContent).toBe(
      form === 'async' ? 'Ошибки обработки' : 'Ошибки',
    );
  });
});

describe('one filled field is enough', () => {
  const codes: Record<Form, string> = {
    grpc: 'ABORTED',
    websocket: '4401',
    async: 'E1',
    data: 'E1',
    generic: 'E1',
  };

  it.each(FORMS)('%s: code only', async (form) => {
    const { detail } = await openDetail({
      ...BASES[form],
      errors: [createRow(form, 'e', { code: codes[form] })],
    });

    expect(errorCells(detail)).toEqual([[codes[form], '']]);
  });

  it.each(FORMS)('%s: description only', async (form) => {
    const errors = [createRow(form, 'e', { description: 'сбой' })];
    const { detail } = await openDetail({ ...BASES[form], errors });

    expect(errorCells(detail)).toEqual([['', 'сбой']]);
  });
});

describe('an empty HTTP response is not visible', () => {
  it.each<[string, RawRecord]>([
    ['id only', {}],
    ['a description of spaces and a line break', { description: '  \n ' }],
    ['empty header and body lists', { headers: [], body: [] }],
    ['an example of spaces only', { example: '   ' }],
  ])('%s', async (_name, content) => {
    const responses = [
      { id: 'r1', status: 200, description: 'готово' },
      { id: 'r2', ...content },
    ];
    const { detail } = await openDetail({ ...BASES.http, responses });

    expect(cardTexts(detail, 'responses')).toEqual([['200', 'готово']]);
    expect(sectionOf(detail, 'errors')).toBeNull();
  });
});

describe('a response with one filled part is visible in the detail and in the export', () => {
  const field = { id: 'f', name: 'Retry', type: 'int' };

  it.each<[string, RawRecord, { inDetail: string; inExport: string }]>([
    ['code 204', { status: 204 }, { inDetail: '204', inExport: '**Ответ 204**' }],
    ['code 0', { status: 0 }, { inDetail: '0', inExport: '**Ответ 0**' }],
    ['a description', { description: 'готово' }, { inDetail: 'готово', inExport: '\nготово\n' }],
    ['one header', { headers: [field] }, { inDetail: 'Retry', inExport: '| Retry | int |' }],
    ['one body field', { body: [field] }, { inDetail: 'Retry', inExport: '| Retry | int |' }],
    [
      'a body field with nothing in it',
      { body: [{ id: 'f', name: '', type: '' }] },
      { inDetail: 'Поле', inExport: '|  |  | нет |  |' },
    ],
    ['an example', { example: '{"a":1}' }, { inDetail: '{"a":1}', inExport: '{"a":1}' }],
  ])('%s', async (_name, content, { inDetail, inExport }) => {
    const contract = { ...BASES.http, responses: [{ id: 'r1', ...content }] };
    const { detail } = await openDetail(contract);
    const part = sectionOf(detail, 'responses')!;

    expect([...part.children]).toHaveLength(2); // The heading and one card
    expect(part.textContent).toContain(inDetail);
    const text = spec(contract);

    expect(text.slice(text.indexOf('**Ответы**'))).toContain(inExport);
    expect(text.match(/^\*\*Ответ( \d+)?\*\*$/gm)).toHaveLength(1);
  });
});

describe('a section without rows leaves no heading', () => {
  const field = { id: 'f', name: 'a', type: 'string' };

  it.each<[Form | 'http', RawRecord, string[]]>([
    ['async', { payload: [field] }, ['Кто за что отвечает', 'Сообщение']],
    [
      'grpc',
      { request: { message: 'Req' }, response: { message: 'Res' } },
      ['Кто за что отвечает', 'Запрос', 'Результат'],
    ],
    [
      'data',
      { condition: [field], result: [field], consistency: 'в одной транзакции' },
      ['Кто за что отвечает', 'Операция', 'Результат', 'Согласованность и транзакции'],
    ],
    ['http', { body: [field] }, ['Кто за что отвечает', 'Запрос']],
  ])('%s', async (form, parts, expected) => {
    const empty =
      form === 'http'
        ? { responses: [{ id: 'r1' }, { id: 'r2', description: ' ', headers: [] }] }
        : {
            errors: [createRow(form, 'e1'), createRow(form, 'e2', { code: ' ', description: ' ' })],
          };
    const { detail } = await openDetail({
      ...BASES[form],
      responsibility: { from: 'шлёт' },
      ...parts,
      ...empty,
    });

    expect(headings(detail)).toEqual(expected);
  });
});

interface Check {
  expected: { ok: unknown[]; errors: unknown[] };
  about: string;
}

type Dice = ReturnType<typeof diceOf>;

function isBlank(value: unknown) {
  return typeof value !== 'string' || value.trim() === '';
}

function fieldNames(value: unknown) {
  return ((value ?? []) as RawRecord[]).map((field) => field['name'] as string);
}

function tableCells(table: string) {
  return table
    .split('\n')
    .slice(2)
    .map((line) => line.split('|').map((cell) => cell.trim()));
}

/** The order of calls defines the cases, so changing it changes what is tested */
function diceOf(seed: number) {
  const next = seededRandom(seed);
  const pick = <Item,>(list: readonly Item[]): Item => list[Math.floor(next() * list.length)]!;
  const text = (mark: string): string | undefined =>
    pick([undefined, '', ' ', ' \n\t ', mark, mark]);
  const put = (target: RawRecord, key: string, value: unknown) => {
    if (value !== undefined) {
      target[key] = value;
    }
  };

  return { next, pick, text, put };
}

function randomRow(dice: Dice, form: ResponseForm, i: number): RawRecord {
  const { pick, text, put } = dice;
  const response: RawRecord = { id: pick(['same', `r${i}`]) };

  if (form === 'http') {
    put(
      response,
      'status',
      pick([undefined, undefined, 0, 99, 200, 200, 204.5, 302, 399, 400, 401, 401, 599, 1000]),
    );
    put(response, 'description', text(`d${i}`));
    put(response, 'example', text(`x${i}`));

    for (const key of ['headers', 'body']) {
      const name = pick(['', `${key[0]}${i}`]);

      put(response, key, pick([undefined, undefined, [], [{ id: 'f', name, type: '' }]]));
    }
  } else {
    put(response, keyOf(form), text(`c${i}`) ?? (form === 'grpc' ? '' : undefined));
    put(response, 'description', text(`d${i}`));
    put(response, form === 'grpc' ? 'code' : 'status', pick([undefined, 'FOREIGN']));
  }

  return response;
}

function isFilledHttpRow(row: RawRecord): boolean {
  if (row['status'] !== undefined || !isBlank(row['description']) || !isBlank(row['example'])) {
    return true;
  }

  return fieldNames(row['headers']).length + fieldNames(row['body']).length > 0;
}

function expectedRows(form: ResponseForm, rows: RawRecord[]) {
  // The test works out the expectation itself: which rows are filled and in what order they stand
  const cellOf = (value: unknown) => (isBlank(value) ? '' : (value as string));
  let expected: { ok: unknown[]; errors: unknown[] };
  let filled: RawRecord[];

  if (form === 'http') {
    filled = rows.filter(isFilledHttpRow);
    const shape = (response: RawRecord) => [
      response['status'] === undefined ? '' : String(response['status']),
      cellOf(response['description']),
      fieldNames(response['headers']),
      fieldNames(response['body']),
      cellOf(response['example']),
    ];
    const codes = [...new Set(filled.map((response) => response['status'] as number | undefined))];
    const known = codes.filter((code) => code !== undefined).sort((left, right) => left - right);
    const by = (list: (number | undefined)[]) =>
      list
        .flatMap((status) => filled.filter((response) => response['status'] === status))
        .map(shape);

    expected = {
      ok: by([...known.filter((status) => status < 400), undefined]),
      errors: by(known.filter((status) => status >= 400)),
    };
  } else {
    filled = rows.filter((row) => !isBlank(row[keyOf(form)]) || !isBlank(row['description']));
    expected = {
      ok: [],
      errors: filled.map((response) => [
        cellOf(response[keyOf(form)]),
        cellOf(response['description']),
      ]),
    };
  }

  return { expected, filled };
}

function shownSection(sections: ReturnType<typeof detailSections>, key: string, about: string) {
  return sections
    .filter((section) => section.key === key)
    .flatMap((section) => {
      expect(section.items.length, `section without rows, ${about}`).toBeGreaterThan(0);

      return section.items;
    })
    .flatMap(shownRows);
}

function shownRows(item: DetailItem): unknown[] {
  if (item.kind === 'codes') {
    return item.rows.map((row) => [row.code.trim(), row.description.trim()]);
  }

  if (item.kind !== 'outcome') {
    return [];
  }

  const block = (label: string) =>
    item.items.flatMap((entry) =>
      entry.kind === 'fields' && entry.label === label
        ? entry.fields.map((field) => field.name)
        : [],
    );
  const example = item.items.flatMap((entry) => (entry.kind === 'example' ? [entry.text] : []));

  return [
    [
      item.code,
      item.description.trim(),
      block('block.headers'),
      block('block.responseBody'),
      example.join(''),
    ],
  ];
}

function parseOutcomes(part: string[]) {
  const out: [string, string, string[], string[], string][] = [];

  part.forEach((block, i) => {
    const caption = /^\*\*Ответ ?([^*]*)\*\*$/.exec(block);

    if (caption) {
      out.push([caption[1]!, '', [], [], '']);

      return;
    }

    const last = out.at(-1)!;
    const under = part[i - 1];

    if (block.startsWith('```')) {
      last[4] = block.split('\n')[1]!;
    } else if (block.startsWith('| ')) {
      last[under === '**Заголовки**' ? 2 : 3] = tableCells(block).map((row) => row[1]!);
    } else if (!block.startsWith('**')) {
      last[1] = block;
    }
  });

  return out;
}

function expectExported(form: ResponseForm, contract: RawRecord, { expected, about }: Check) {
  const blocks = spec(contract).trimEnd().split('\n\n');
  const okAt = blocks.indexOf('**Ответы**');
  const errorsAt = blocks.indexOf('**Ошибки**');

  expect([okAt >= 0, errorsAt >= 0], `headers, ${about}`).toEqual([
    expected.ok.length > 0,
    expected.errors.length > 0,
  ]);

  if (form === 'http') {
    const end = errorsAt < 0 ? blocks.length : errorsAt;

    expect(
      {
        ok: okAt < 0 ? [] : parseOutcomes(blocks.slice(okAt + 1, end)),
        errors: errorsAt < 0 ? [] : parseOutcomes(blocks.slice(errorsAt + 1)),
      },
      `export, ${about}`,
    ).toEqual(expected);
  } else {
    const table =
      errorsAt < 0 ? [] : tableCells(blocks[errorsAt + 1]!).map((row) => [row[1], row[2]]);

    expect(table, `export, ${about}`).toEqual(expected.errors);
  }
}

function hiddenKind(size: number, hidden: number) {
  if (hidden === 0) {
    return 'none';
  }

  if (hidden === size) {
    return 'all';
  }

  return 'some';
}

function listKeyOf(form: ResponseForm) {
  return form === 'http' ? 'responses' : 'errors';
}

describe('the detail and the export show the same set of rows', () => {
  const COUNT = 600;
  const SEED = 833;

  it(`${COUNT} contracts of six forms, seed ${SEED}`, () => {
    const dice = diceOf(SEED);
    const totals = { some: 0, all: 0, none: 0 };

    for (let index = 0; index < COUNT; index++) {
      const form = dice.pick([...FORMS, 'http' as const]);
      const size = dice.pick([0, 1, 2, 3, 5]);
      const rows = Array.from({ length: size }, (_, i) => randomRow(dice, form, i));
      const contract: RawRecord = { ...BASES[form] };
      const isListOmitted = size === 0 && dice.next() < 0.5;

      if (!isListOmitted) {
        contract[listKeyOf(form)] = rows;
      }

      const about = `seed ${SEED}, contract ${index}: ${JSON.stringify(contract)}`;
      const frozen = JSON.stringify(contract);
      const { expected, filled } = expectedRows(form, rows);
      const sections = detailSections(contract as unknown as Contract);
      const shown = (key: string) => shownSection(sections, key, about);

      expect({ ok: shown('responses'), errors: shown('errors') }, `detail, ${about}`).toEqual(
        expected,
      );
      expectExported(form, contract, { expected, about });
      expect(JSON.stringify(contract), 'the contract was changed').toBe(frozen);

      if (size > 0) {
        totals[hiddenKind(size, size - filled.length)]++;
      }
    }

    // Control: the sample holds the cases it was made for
    for (const kind of ['some', 'all', 'none'] as const) {
      expect(totals[kind], kind).toBeGreaterThan(20);
    }
  });
});

it('in edit mode an empty row is in place and can be filled', async () => {
  const { user } = await openDetail(BASES.data);
  const press = (name: string) => user.click(screen.getByRole('button', { name }));

  await press('Изменить');
  await press('Добавить ошибку');
  await press('Готово');
  expect(sectionOf(screen.getByTestId('contract-detail'), 'errors')).toBeNull();
  await press('Изменить');
  const code = screen.getByRole<HTMLInputElement>('textbox', { name: 'Код' });

  expect(code.value).toBe('');
  await user.type(code, 'not_found');
  await press('Готово');
  expect(errorCells(screen.getByTestId('contract-detail'))).toEqual([['not_found', '']]);
});

describe('a row without a code has no empty label', () => {
  it.each<[Form, string | undefined]>([
    ['grpc', undefined],
    ['websocket', '  '],
    ['async', undefined],
    ['data', ''],
    ['generic', '  '],
  ])('%s, code %j', async (form, code) => {
    const errors = [
      createRow(form, 'e1', { code, description: 'сбой' }),
      createRow(form, 'e2', { code: 'E2', description: 'отказ' }),
    ];
    const { detail } = await openDetail({ ...BASES[form], errors });
    const rows = [...sectionOf(detail, 'errors')!.querySelectorAll('tbody tr')];
    const tags = rows.map((row) =>
      [...row.querySelectorAll('[data-tone]')].map((tag) => tag.textContent),
    );

    expect(rows.map((row) => row.lastElementChild!.textContent)).toEqual(['сбой', 'отказ']);
    expect(tags).toEqual([[], ['E2']]);
  });

  it('a reply name made of spaces: no label, the sides and the text are there', async () => {
    const replies = [{ id: 'r', name: '  ', direction: 'backward', when: 'потом' }];
    const { detail } = await openDetail({ ...BASES.websocket, replies });
    const card = sectionOf(detail, 'messages')!.children[2]!;

    expect(card.querySelectorAll('[data-tone]')).toHaveLength(0);
    expect(cardTexts(detail, 'messages')[1]).toEqual(['API → Web', 'потом']);
  });
});

it('a reply message with only a direction is in both places', async () => {
  const contract = {
    ...BASES.websocket,
    replies: [{ id: 'r1', name: '', direction: 'backward' }],
  };
  const { detail } = await openDetail(contract);

  expect(cardTexts(detail, 'messages')).toEqual([['sub', 'Web → API'], ['API → Web']]);
  expect(spec(contract)).toContain('**Ответное сообщение**\n\nAPI → Web\n');
});

async function openApp(contracts: RawRecord[]) {
  const user = userEvent.setup();
  const storage = new MemoryStorage();

  await storage.mkdir('/config/app');
  await saveSettings(storage, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    language: 'ru',
    autosave: false,
  });
  await storage.mkdir(DEFAULT_PROJECTS_ROOT);
  const created = unwrap(
    await createProject(storage, { root: DEFAULT_PROJECTS_ROOT, name: 'Shop' }),
  );
  const added = unwrap(await createSchema({ adapter: storage, project: created }, 'Вход'));
  const project = unwrap(
    await saveSchema(
      { adapter: storage, project: added.project },
      {
        ...added.schema,
        nodes: [createNode('n1', 'client', 'Web'), createNode('n2', 'service', 'API')],
        edges: [
          {
            ...createEdge({ id: 'e1', type: 'http', from: 'n1', to: 'n2' }),
            contractCount: contracts.length,
          },
        ],
        layout: { nodes: { n1: { x: 0, y: 0 }, n2: { x: 200, y: 0 } }, edges: {} },
      },
    ),
  );
  const file = `${project.dir}/${contractsFileOf(project.manifest.schemas[0]!.file)}`;
  const before = JSON.stringify({
    formatVersion: 1,
    schemaId: added.schema.id,
    edges: { e1: contracts },
  });

  await storage.putFile(file, before);
  const platform = makePlatform(storage);

  render(<App platform={async () => platform} />);
  await user.click(await screen.findByTestId('project-row'));
  await screen.findByTestId('title-block');
  storage.startLog();
  fireEvent.click(await screen.findByTestId('pick-e1'));
  fireEvent.click(await screen.findByTestId('contracts-entry'));
  await screen.findAllByTestId('contract-row');

  return { user, storage, file, before };
}

function save() {
  return fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });
}

function saveState() {
  return screen.getByTestId('save-status').getAttribute('data-state');
}

it('viewing writes nothing, the list row stays as it was', async () => {
  const { user, storage, file, before } = await openApp([
    { ...BASES.data, errors: [{ id: 'e1' }, { id: 'e2', code: 'E2' }] },
    { ...BASES.http, id: 'c2', path: '', responses: [{ id: 'r1' }, { id: 'r2', status: 404 }] },
  ]);
  const names = () =>
    screen
      .getAllByTestId('contract-row')
      .map((element) => rowButton(element).getAttribute('aria-label'));
  const list = names();

  expect(list[0]).toContain('ошибки E2');
  expect(list[1]).toContain('ошибки 404');
  expect(list[0]).not.toContain('не заполнен');
  expect(list[1]).toContain('не заполнен');

  for (const i of [0, 1]) {
    await user.click(rowButton(screen.getAllByTestId('contract-row')[i]!));
    await screen.findByTestId('contract-detail');
    await user.keyboard('{Escape}');
    await screen.findAllByTestId('contract-row');
  }

  expect(names()).toEqual(list);
  expect(saveState()).toBe('saved');
  save();
  await waitFor(() => expect(saveState()).toBe('saved'));
  const onContracts = storage.takeLog().filter((entry) => entry.path.includes('.contracts.'));

  // The entry into the contracts and nothing after it: no write, no copy, no second look
  expect(onContracts).toEqual([
    { op: 'fileMark', path: file },
    { op: 'readText', path: file },
  ]);
  expect(await storage.readText(file)).toBe(before);
});

describe('a foreign key does not fill a row and is not lost', () => {
  it.each<[string, RawRecord]>([
    ['data', { ...BASES.data, errors: [{ id: 'e1', status: 404 }] }],
    ['grpc', { ...BASES.grpc, errors: [{ id: 'e1', status: '', code: '5' }] }],
  ])('%s', async (_name, contract) => {
    const { user, storage, file, before } = await openApp([contract]);

    await user.click(rowButton(screen.getByTestId('contract-row')));
    const detail = await screen.findByTestId('contract-detail');

    expect(sectionOf(detail, 'errors')).toBeNull();
    expect(within(detail).queryByText(/404|^5$/)).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Изменить' }));
    fireEvent.change(screen.getByLabelText('Описание поведения'), { target: { value: 'новое' } });
    save();
    await waitFor(async () => expect(await storage.readText(file)).not.toBe(before));
    const saved = JSON.parse(await storage.readText(file)) as {
      edges: Record<string, RawRecord[]>;
    };

    expect(saved.edges['e1']).toEqual([{ ...contract, description: 'новое' }]);
  });
});
