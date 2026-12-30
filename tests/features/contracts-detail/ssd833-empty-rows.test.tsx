// SSD-833 (тестер): незаполненная строка ошибки или ответа HTTP не видна ни в детали, ни в экспорте, а в правке и в
// файле остаётся. Настоящий экран со стором; S-8 и S-9 - всё приложение с хранилищем в памяти. Что строка
// заполнена, тест решает сам по G-1, G-2, G-4 и G-6 тикета, функций продукта для этого не берёт.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { useEditor } from '@/editor';
import { createContractsMarkdown } from '@/export/contracts';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import { exportSchemaMarkdown } from '@/export/markdown';
import {
  DEFAULT_PROJECTS_ROOT,
  makePlatform,
  SETTINGS_PATH,
} from '@/features/app-context/test-support';
import { detailSections } from '@/features/contracts/detail-model';
import {
  createEdge,
  mount,
  newStore,
  createNode,
  rowButton,
} from '@/features/contracts/test-support';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { unwrap } from '@/storage/testing/results';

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

type Raw = Record<string, unknown>;
type Form = 'grpc' | 'websocket' | 'async' | 'data' | 'generic';

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const BASES: Record<Form | 'http', Raw> = {
  http: { id: 'c1', form: 'http', method: 'GET', path: '/x' },
  grpc: { id: 'c1', form: 'grpc', service: 'S', method: 'M', call: 'unary' },
  websocket: { id: 'c1', form: 'websocket', message: { name: 'sub', direction: 'forward' } },
  async: { id: 'c1', form: 'async', name: 'Paid', channel: 'o', direction: 'forward' },
  data: { id: 'c1', form: 'data', operation: 'read', object: 'users' },
  generic: { id: 'c1', form: 'generic', operation: 'resize' },
};
const FORMS: Form[] = ['grpc', 'websocket', 'async', 'data', 'generic'];

/** Ключ кода формы: у gRPC это статус. */
function keyOf(form: Form) {
  return form === 'grpc' ? 'status' : 'code';
}

/** Статус gRPC в файле обязателен, поэтому «не задан» у него - пустая строка. */
function codeField(form: Form, code?: string) {
  if (code !== undefined) {
    return { [keyOf(form)]: code };
  }

  if (form === 'grpc') {
    return { status: '' };
  }

  return {};
}

function createRow(form: Form, id: string, code?: string, description?: string): Raw {
  return {
    id,
    ...codeField(form, code),
    ...(description === undefined ? {} : { description }),
  };
}

async function openDetail(contract: Raw) {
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

/** Строки таблицы ошибок: ячейки «код, описание». */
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

function spec(contract: Raw): string {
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

describe('SSD-833 S-1: пустая строка ошибки в детали не видна', () => {
  it.each(FORMS)('%s', async (form) => {
    const { detail } = await openDetail({
      ...BASES[form],
      errors: [
        createRow(form, 'e1', 'A1', 'один'),
        createRow(form, 'e2'),
        createRow(form, 'e3', 'B2', 'два'),
        createRow(form, 'e4', '  ', ' \n '),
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

describe('SSD-833 S-2: достаточно одного заполненного поля', () => {
  const codes: Record<Form, string> = {
    grpc: 'ABORTED',
    websocket: '4401',
    async: 'E1',
    data: 'E1',
    generic: 'E1',
  };

  it.each(FORMS)('%s: только код', async (form) => {
    const { detail } = await openDetail({
      ...BASES[form],
      errors: [createRow(form, 'e', codes[form])],
    });

    expect(errorCells(detail)).toEqual([[codes[form], '']]);
  });
  it.each(FORMS)('%s: только описание', async (form) => {
    const errors = [createRow(form, 'e', undefined, 'сбой')];
    const { detail } = await openDetail({ ...BASES[form], errors });

    expect(errorCells(detail)).toEqual([['', 'сбой']]);
  });
});

describe('SSD-833 S-3: пустой ответ HTTP не виден', () => {
  it.each<[string, Raw]>([
    ['только id', {}],
    ['описание из пробелов и переноса строки', { description: '  \n ' }],
    ['пустые списки заголовков и тела', { headers: [], body: [] }],
    ['пример из одних пробелов', { example: '   ' }],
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

describe('SSD-833 S-4: ответ с одной заполненной частью виден в детали и в экспорте', () => {
  const field = { id: 'f', name: 'Retry', type: 'int' };

  it.each<[string, Raw, string, string]>([
    ['код 204', { status: 204 }, '204', '**Ответ 204**'],
    ['код 0', { status: 0 }, '0', '**Ответ 0**'],
    ['описание', { description: 'готово' }, 'готово', '\nготово\n'],
    ['один заголовок', { headers: [field] }, 'Retry', '| Retry | int |'],
    ['одно поле тела', { body: [field] }, 'Retry', '| Retry | int |'],
    [
      'поле тела без всего',
      { body: [{ id: 'f', name: '', type: '' }] },
      'Поле',
      '|  |  | нет |  |',
    ],
    ['пример', { example: '{"a":1}' }, '{"a":1}', '{"a":1}'],
  ])('%s', async (_name, content, inDetail, inExport) => {
    const contract = { ...BASES.http, responses: [{ id: 'r1', ...content }] };
    const { detail } = await openDetail(contract);
    const part = sectionOf(detail, 'responses')!;

    expect([...part.children]).toHaveLength(2); // заголовок и одна карточка
    expect(part.textContent).toContain(inDetail);
    const text = spec(contract);

    expect(text.slice(text.indexOf('**Ответы**'))).toContain(inExport);
    expect(text.match(/^\*\*Ответ( \d+)?\*\*$/gm)).toHaveLength(1);
  });
});

describe('SSD-833 S-5: от раздела без строк не остаётся заголовка', () => {
  const field = { id: 'f', name: 'a', type: 'string' };

  it.each<[Form | 'http', Raw, string[]]>([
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
        : { errors: [createRow(form, 'e1'), createRow(form, 'e2', ' ', ' ')] };
    const { detail } = await openDetail({
      ...BASES[form],
      responsibility: { from: 'шлёт' },
      ...parts,
      ...empty,
    });

    expect(headings(detail)).toEqual(expected);
  });
});

/** Генератор с зерном: последовательность одна и та же на любой машине. */
function random(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

describe('SSD-833 S-6: деталь и экспорт показывают один набор строк', () => {
  const COUNT = 600;
  const SEED = 833;
  const blank = (value: unknown) => typeof value !== 'string' || value.trim() === '';

  it(`${COUNT} контрактов шести форм, зерно ${SEED}`, () => {
    const next = random(SEED);
    const pick = <Item,>(list: readonly Item[]): Item => list[Math.floor(next() * list.length)]!;
    const text = (mark: string): string | undefined =>
      pick([undefined, '', ' ', ' \n\t ', mark, mark]);
    const put = (target: Raw, key: string, value: unknown) => {
      if (value !== undefined) {
        target[key] = value;
      }
    };

    const totals = { some: 0, all: 0, none: 0 };

    for (let index = 0; index < COUNT; index++) {
      const form = pick([...FORMS, 'http' as const]);
      const size = pick([0, 1, 2, 3, 5]);
      const rows: Raw[] = [];

      for (let i = 0; i < size; i++) {
        const response: Raw = { id: pick(['same', `r${i}`]) };

        if (form === 'http') {
          put(
            response,
            'status',
            pick([
              undefined,
              undefined,
              0,
              99,
              200,
              200,
              204.5,
              302,
              399,
              400,
              401,
              401,
              599,
              1000,
            ]),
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

        rows.push(response);
      }

      const contract: Raw = {
        ...BASES[form],
        ...(size === 0 && next() < 0.5 ? {} : { [form === 'http' ? 'responses' : 'errors']: rows }),
      };
      const about = `зерно ${SEED}, контракт ${index}: ${JSON.stringify(contract)}`;
      const frozen = JSON.stringify(contract);

      // Ожидание считает тест: какие строки заполнены и в каком порядке они стоят.
      const cellOf = (value: unknown) => (blank(value) ? '' : (value as string));
      const fieldsOf = (value: unknown) =>
        ((value ?? []) as Raw[]).map((field) => field['name'] as string);
      let expected: { ok: unknown[]; errors: unknown[] };
      let filled: Raw[];

      if (form === 'http') {
        filled = rows.filter(
          (row) =>
            row['status'] !== undefined ||
            !blank(row['description']) ||
            !blank(row['example']) ||
            fieldsOf(row['headers']).length + fieldsOf(row['body']).length > 0,
        );
        const shape = (response: Raw) => [
          response['status'] === undefined ? '' : String(response['status']),
          cellOf(response['description']),
          fieldsOf(response['headers']),
          fieldsOf(response['body']),
          cellOf(response['example']),
        ];
        const codes = [
          ...new Set(filled.map((response) => response['status'] as number | undefined)),
        ];
        const known = codes
          .filter((code) => code !== undefined)
          .sort((left, right) => left - right);
        const by = (list: (number | undefined)[]) =>
          list
            .flatMap((status) => filled.filter((response) => response['status'] === status))
            .map(shape);

        expected = {
          ok: by([...known.filter((status) => status < 400), undefined]),
          errors: by(known.filter((status) => status >= 400)),
        };
      } else {
        filled = rows.filter((row) => !blank(row[keyOf(form)]) || !blank(row['description']));
        expected = {
          ok: [],
          errors: filled.map((response) => [
            cellOf(response[keyOf(form)]),
            cellOf(response['description']),
          ]),
        };
      }

      // Деталь.
      const sections = detailSections(contract as unknown as Contract);
      const shown = (key: string): unknown[] =>
        sections
          .filter((section) => section.key === key)
          .flatMap((section) => {
            expect(section.items.length, `раздел без строк, ${about}`).toBeGreaterThan(0);

            return section.items;
          })
          .flatMap((item): unknown[] => {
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
            const example = item.items.flatMap((entry) =>
              entry.kind === 'example' ? [entry.text] : [],
            );

            return [
              [
                item.code,
                item.description.trim(),
                block('block.headers'),
                block('block.responseBody'),
                example.join(''),
              ],
            ];
          });

      expect({ ok: shown('responses'), errors: shown('errors') }, `деталь, ${about}`).toEqual(
        expected,
      );

      // Экспорт: блоки после заголовков «Ответы» и «Ошибки».
      const blocks = spec(contract).trimEnd().split('\n\n');
      const okAt = blocks.indexOf('**Ответы**');
      const errorsAt = blocks.indexOf('**Ошибки**');

      expect([okAt >= 0, errorsAt >= 0], `заголовки, ${about}`).toEqual([
        expected.ok.length > 0,
        expected.errors.length > 0,
      ]);
      const cells = (table: string) =>
        table
          .split('\n')
          .slice(2)
          .map((line) => line.split('|').map((cell) => cell.trim()));

      if (form !== 'http') {
        const table =
          errorsAt < 0 ? [] : cells(blocks[errorsAt + 1]!).map((row) => [row[1], row[2]]);

        expect(table, `экспорт, ${about}`).toEqual(expected.errors);
      } else {
        const parse = (part: string[]) => {
          const out: [string, string, string[], string[], string][] = [];

          part.forEach((block, i) => {
            const caption = /^\*\*Ответ ?([^*]*)\*\*$/.exec(block);

            if (caption) {
              return void out.push([caption[1]!, '', [], [], '']);
            }

            const last = out.at(-1)!;
            const under = part[i - 1];

            if (block.startsWith('```')) {
              last[4] = block.split('\n')[1]!;
            } else if (block.startsWith('| ')) {
              last[under === '**Заголовки**' ? 2 : 3] = cells(block).map((row) => row[1]!);
            } else if (!block.startsWith('**')) {
              last[1] = block;
            }
          });

          return out;
        };

        const end = errorsAt < 0 ? blocks.length : errorsAt;

        expect(
          {
            ok: okAt < 0 ? [] : parse(blocks.slice(okAt + 1, end)),
            errors: errorsAt < 0 ? [] : parse(blocks.slice(errorsAt + 1)),
          },
          `экспорт, ${about}`,
        ).toEqual(expected);
      }

      expect(JSON.stringify(contract), 'контракт не изменён').toBe(frozen);

      if (size > 0) {
        const hidden = size - filled.length;

        const hiddenKind = () => {
          if (hidden === 0) {
            return 'none';
          }

          if (hidden === size) {
            return 'all';
          }

          return 'some';
        };

        totals[hiddenKind()]++;
      }
    }

    // Контроль выборки: случаи, ради которых она нужна, в ней есть.
    for (const kind of ['some', 'all', 'none'] as const) {
      expect(totals[kind], kind).toBeGreaterThan(20);
    }
  });
});

it('SSD-833 S-7: в правке пустая строка на месте, её можно заполнить', async () => {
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

describe('SSD-833 S-10: у строки без кода нет пустой метки', () => {
  it.each<[Form, string | undefined]>([
    ['grpc', undefined],
    ['websocket', '  '],
    ['async', undefined],
    ['data', ''],
    ['generic', '  '],
  ])('%s, код %j', async (form, code) => {
    const errors = [createRow(form, 'e1', code, 'сбой'), createRow(form, 'e2', 'E2', 'отказ')];
    const { detail } = await openDetail({ ...BASES[form], errors });
    const rows = [...sectionOf(detail, 'errors')!.querySelectorAll('tbody tr')];
    const tags = rows.map((row) =>
      [...row.querySelectorAll('[data-tone]')].map((tag) => tag.textContent),
    );

    expect(rows.map((row) => row.lastElementChild!.textContent)).toEqual(['сбой', 'отказ']);
    expect(tags).toEqual([[], ['E2']]);
  });

  it('имя ответного сообщения из пробелов: метки нет, стороны и текст есть', async () => {
    const replies = [{ id: 'r', name: '  ', direction: 'backward', when: 'потом' }];
    const { detail } = await openDetail({ ...BASES.websocket, replies });
    const card = sectionOf(detail, 'messages')!.children[2]!;

    expect(card.querySelectorAll('[data-tone]')).toHaveLength(0);
    expect(cardTexts(detail, 'messages')[1]).toEqual(['API → Web', 'потом']);
  });
});

it('SSD-833 S-11: ответное сообщение только с направлением есть в обоих местах', async () => {
  const contract = {
    ...BASES.websocket,
    replies: [{ id: 'r1', name: '', direction: 'backward' }],
  };
  const { detail } = await openDetail(contract);

  expect(cardTexts(detail, 'messages')).toEqual([['sub', 'Web → API'], ['API → Web']]);
  expect(spec(contract)).toContain('**Ответное сообщение**\n\nAPI → Web\n');
});

// ---- S-8, S-9: всё приложение

async function openApp(contracts: Raw[]) {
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

it('SSD-833 S-8: просмотр ничего не пишет, строка списка прежняя', async () => {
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
  const log = storage.takeLog();

  expect(log.length, 'контроль: журнал включён, чтение контрактов в нём есть').toBeGreaterThan(0);
  expect(
    JSON.stringify(log.filter((entry) => !/^(read|exists|list)/.test(entry.op))),
  ).not.toContain('.contracts.json');
  expect(await storage.readText(file)).toBe(before);
});

describe('SSD-833 S-9: чужой ключ строку не заполняет и не теряется', () => {
  it.each<[string, Raw]>([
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
    const saved = JSON.parse(await storage.readText(file)) as { edges: Record<string, Raw[]> };

    expect(saved.edges['e1']).toEqual([{ ...contract, description: 'новое' }]);
  });
});
