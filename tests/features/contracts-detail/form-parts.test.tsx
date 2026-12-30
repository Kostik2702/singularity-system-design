// HTTP responses, gRPC streams, WebSocket messages and long texts in the detail and in the export.
// Expectations are written out from the requirements by hand, not taken from the code.
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaEdge, SchemaNode } from '@/common/types/model/schema/schema';
import { useEditor } from '@/editor';
import { createContractsMarkdown } from '@/export/contracts';
import { exportSchemaMarkdown } from '@/export/markdown';
import {
  DEFAULT_PROJECTS_ROOT,
  makePlatform,
  SETTINGS_PATH,
} from '@/features/app-context/test-support';
import { createEdge, mount, newStore, rowButton } from '@/features/contracts/test-support';
import { contractsMarkdownLabels } from '@/features/export/contracts-labels';
import { ensureContractsNamespace, initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { unwrap } from '@/storage/testing/results';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { Language } from '@/common/types/i18n/languages';
import type { EdgeEnds } from '@/model/fixtures-graph';
import { createNode } from '@/model/fixtures-graph';

// The export and settings dialogs load their code on first open, which a slow machine takes over a second to do
configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });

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

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const HTTP: RawRecord = { id: 'c1', form: 'http', method: 'POST', path: '/login' };
const WEBSOCKET_CONTRACT: RawRecord = { id: 'c1', form: 'websocket' };
const GRPC: RawRecord = { id: 'c1', form: 'grpc', service: 'Auth', method: 'Login' };

async function openDetail(type: string, contract: RawRecord, { from, to }: EdgeEnds) {
  const user = userEvent.setup();
  const store = newStore(
    [createNode('n1', 'client', from), createNode('n2', 'service', to)],
    [createEdge({ id: 'e1', type, from: 'n1', to: 'n2' })],
    { e1: [contract as unknown as Contract] },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' }, { language: 'ru' });
  await user.click(rowButton(await screen.findByTestId('contract-row')));

  return { user, store, detail: await screen.findByTestId('contract-detail') };
}

function sectionOf(detail: HTMLElement, key: string) {
  return detail.querySelector<HTMLElement>(`[data-section="${key}"]`);
}

function cardsOf(detail: HTMLElement, key: string): HTMLElement[] {
  return [...(sectionOf(detail, key)?.children ?? [])].slice(1) as HTMLElement[];
}

function headOf(card: HTMLElement): string[] {
  return [...card.firstElementChild!.children]
    .map((element) => element.textContent ?? '')
    .filter((text) => text !== '');
}

function spec(
  type: string,
  contract: RawRecord,
  {
    from = 'Web App',
    to = 'Auth Service',
    lang: language = 'ru' as Language,
    target = 'service',
  } = {},
): string {
  initI18n(language);
  const nodes: SchemaNode[] = [createNode('n1', 'client', from), createNode('n2', target, to)];
  const edges: SchemaEdge[] = [createEdge({ id: 'e1', type, from: 'n1', to: 'n2' })];
  const schema = blankSchema({
    name: 'S',
    nodes,
    edges,
    layout: { nodes: { n1: { x: 0, y: 0 }, n2: { x: 200, y: 0 } }, edges: {} },
  });
  const doc = { formatVersion: 1, schemaId: schema.id, edges: { e1: [contract] } };

  return exportSchemaMarkdown(
    schema,
    { nodes: 'N', edges: 'E', notes: 'Z', schemas: 'S', fields: {} },
    {
      doc: doc as unknown as ContractsFile,
      renderer: createContractsMarkdown(contractsMarkdownLabels()),
    },
  );
}

function count(text: string, part: string) {
  return text.split(part).length - 1;
}

function captions(text: string): string[] {
  return text.split('\n').filter((line) => /^\*\*(Ответы|Ошибки|Ответ( [^*]+)?)\*\*$/.test(line));
}

const MIXED: RawRecord[] = [
  { id: 'a', status: 401 },
  { id: 'b', status: 200, description: 'первый' },
  { id: 'c', description: 'прочее' },
  { id: 'd', status: 400 },
  { id: 'e', status: 200, description: 'второй' },
];

describe('responses by code, those without a code last', () => {
  it('detail', async () => {
    const { detail } = await openDetail(
      'http',
      { ...HTTP, responses: MIXED },
      { from: 'Web App', to: 'Auth' },
    );

    expect(cardsOf(detail, 'responses').map(headOf)).toEqual([
      ['200', 'первый'],
      ['200', 'второй'],
      ['прочее'],
    ]);
    expect(cardsOf(detail, 'errors').map(headOf)).toEqual([['400'], ['401']]);
    const headings = [...detail.querySelectorAll('h3')].map((element) => element.textContent);

    expect(headings.slice(-2)).toEqual(['Ответы', 'Ошибки']);
  });

  it('export', () => {
    const text = spec('http', { ...HTTP, responses: MIXED });

    expect(text.slice(text.indexOf('**Ответы**')).trimEnd().split('\n\n')).toEqual([
      '**Ответы**',
      '**Ответ 200**',
      'первый',
      '**Ответ 200**',
      'второй',
      '**Ответ**',
      'прочее',
      '**Ошибки**',
      '**Ответ 400**',
      '**Ответ 401**',
    ]);
  });
});

describe('the error boundary is the same in the list, the detail and the export', () => {
  it.each([
    [99, 'responses'],
    [399, 'responses'],
    [400, 'errors'],
    [599, 'errors'],
    [600, 'errors'],
  ])('code %i: %s', async (code, part) => {
    const contract = {
      ...HTTP,
      responses: [1000, code].map((status, i) => ({ id: `r${i}`, status })),
    };
    const ok = part === 'responses' ? [String(code)] : [];
    const errors = part === 'responses' ? ['1000'] : [String(code), '1000'];

    const text = spec('http', contract);

    const okCaptions =
      ok.length > 0 ? ['**Ответы**', ...ok.map((status) => `**Ответ ${status}**`)] : [];

    expect(captions(text)).toEqual([
      ...okCaptions,
      '**Ошибки**',
      ...errors.map((status) => `**Ответ ${status}**`),
    ]);

    const user = userEvent.setup();
    const store = newStore(
      [createNode('n1', 'client', 'Web'), createNode('n2', 'service', 'API')],
      [createEdge({ id: 'e1', type: 'http', from: 'n1', to: 'n2' })],
      { e1: [contract as unknown as Contract] },
    );

    mount(store, { kind: 'edge', edgeId: 'e1' }, { language: 'ru' });
    const row = rowButton(await screen.findByTestId('contract-row'));
    const name = row.getAttribute('aria-label')!.split(', ');

    expect(name.filter((phrase) => phrase.startsWith('ответы '))).toEqual(
      ok.map((status) => `ответы ${status}`),
    );
    expect(row.getAttribute('aria-label')).toContain(`ошибки ${errors.join(', ')}`);
    await user.click(row);
    const detail = await screen.findByTestId('contract-detail');

    expect(cardsOf(detail, 'responses').map(headOf)).toEqual(ok.map((status) => [status]));
    expect(cardsOf(detail, 'errors').map(headOf)).toEqual(errors.map((status) => [status]));
  });
});

it('an error in the export keeps its description, headers, body and example', () => {
  const text = spec('http', {
    ...HTTP,
    responses: [
      {
        id: 'r1',
        status: 401,
        description: 'Абзац один.\n\nАбзац два.',
        headers: [{ id: 'h', name: 'WWW-Authenticate', type: 'string', required: true }],
        body: [{ id: 'f', name: 'reason', type: 'string' }],
        example: '{"reason":"expired"}',
      },
      { id: 'r2', status: 200, body: [{ id: 'f', name: 'token', type: 'string' }] },
    ],
  });
  const head = '| Поле | Тип | Обязательное | Описание |\n| --- | --- | --- | --- |';

  expect(text.slice(text.indexOf('**Ответы**')).trimEnd().split('\n\n')).toEqual([
    '**Ответы**',
    '**Ответ 200**',
    '**Тело ответа**',
    `${head}\n| token | string | нет |  |`,
    '**Ошибки**',
    '**Ответ 401**',
    'Абзац один.',
    'Абзац два.',
    '**Заголовки**',
    `${head}\n| WWW-Authenticate | string | да |  |`,
    '**Тело ответа**',
    `${head}\n| reason | string | нет |  |`,
    '**Пример**',
    '```json\n{"reason":"expired"}\n```',
  ]);
});

it.each<[string, RawRecord[] | undefined, [number, number]]>([
  [
    'only 200 and 302',
    [
      { id: 'a', status: 302 },
      { id: 'b', status: 200 },
    ],
    [1, 0],
  ],
  ['only 404', [{ id: 'a', status: 404 }], [0, 1]],
  ['no response list', undefined, [0, 0]],
  [
    'a 404 and a response with only an id filled in',
    [{ id: 'a', status: 404 }, { id: 'b' }],
    [0, 1],
  ],
])('headings for %s', (_name, responses, headingCounts) => {
  const contract: RawRecord = { ...HTTP };

  if (responses !== undefined) {
    contract['responses'] = responses;
  }

  const text = spec('http', contract);

  expect(text, 'control: the contract is in the text').toContain('#### POST /login');
  expect([count(text, '**Ответы**'), count(text, '**Ошибки**')]).toEqual(headingCounts);
});

const WORDS: Record<Language, { from: string; to: string; requests: string; responses: string }> = {
  ru: {
    from: 'инициатор',
    to: 'поставщик',
    requests: 'поток запросов',
    responses: 'поток ответов',
  },
  en: {
    from: 'initiator',
    to: 'provider',
    requests: 'stream of requests',
    responses: 'stream of responses',
  },
  uk: {
    from: 'ініціатор',
    to: 'постачальник',
    requests: 'потік запитів',
    responses: 'потік відповідей',
  },
};
const SIDES = { from: 'API Gateway', to: 'Auth Service' };

function partiesOf(text: string) {
  return text.split('\n').filter((line) => /^- (API|Auth) .*\(/.test(line));
}

describe('the export says who sends the stream', () => {
  const calls: [string, boolean, boolean][] = [
    ['unary', false, false],
    ['server-streaming', false, true],
    ['client-streaming', true, false],
    ['bidi-streaming', true, true],
  ];
  const languages: Language[] = ['ru', 'en', 'uk'];

  const cases = languages.flatMap((language) =>
    calls.map(
      ([call, hasRequests, hasResponses]) =>
        [language, call, { hasRequests, hasResponses }] as const,
    ),
  );

  it.each(cases)('%s, %s', async (language, call, { hasRequests, hasResponses }) => {
    initI18n(language);
    await ensureContractsNamespace();
    const world = WORDS[language];
    const lines = partiesOf(spec('grpc', { ...GRPC, call }, { ...SIDES, lang: language })).filter(
      (line) => line.includes(world.from) || line.includes(world.to),
    );

    expect(lines).toEqual([
      `- API Gateway (${world.from}${hasRequests ? `, ${world.requests}` : ''})`,
      `- Auth Service (${world.to}${hasResponses ? `, ${world.responses}` : ''})`,
    ]);
  });
});

describe('the stream side does not depend on the rest of the contents', () => {
  it('server-streaming with no request, response or statuses', () => {
    const text = spec('grpc', { ...GRPC, call: 'server-streaming' }, SIDES);

    expect(text).toContain('\n- Auth Service (поставщик, поток ответов)');
    expect(text).not.toContain('**Ответ**');
  });

  it('bidi-streaming: the responsibility headings have no words about a stream', () => {
    const text = spec(
      'grpc',
      { ...GRPC, call: 'bidi-streaming', responsibility: { from: 'шлёт', to: 'отвечает' } },
      SIDES,
    );

    expect(text).toContain('**Ответственность: API Gateway (инициатор)**');
    expect(text).toContain('**Ответственность: Auth Service (поставщик)**');
    expect(count(text, 'поток ')).toBe(2);
  });

  it('an unknown kind "duplex"', () => {
    const text = spec('grpc', { ...GRPC, title: 'Вход', call: 'duplex' }, SIDES);

    expect(text).toContain('- API Gateway (инициатор)\n- Auth Service (поставщик)\n');
    expect(text).not.toContain('поток ');
    expect(text).toContain('`Auth.Login · duplex`');
  });

  it('WebSocket and a queue have no words about a stream', () => {
    const socket = {
      ...WEBSOCKET_CONTRACT,
      message: { name: 'sub', direction: 'forward' },
      replies: [{ id: 'r', name: 'ev', direction: 'backward' }],
    };
    const queued = { id: 'c1', form: 'async', name: 'Paid', channel: 'o', direction: 'forward' };
    const texts = [spec('websocket', socket), spec('async', queued, { target: 'queue' })];

    expect(texts[0]).toContain('- Web App (открывает соединение)\n');
    expect(texts[1]).toContain('публикует');

    for (const text of texts) {
      expect(text).not.toMatch(/поток (запросов|ответов)/);
    }
  });
});

const CHAT = { from: 'Chat UI', to: 'Chat Server' };
const UP = 'Chat UI → Chat Server';
const DOWN = 'Chat Server → Chat UI';

it('every message has its sides right after the name, available to the screen reader', async () => {
  const { detail } = await openDetail(
    'websocket',
    {
      ...WEBSOCKET_CONTRACT,
      message: { name: 'subscribe', direction: 'forward' },
      replies: [
        { id: 'r1', name: 'subscribed', direction: 'backward' },
        { id: 'r2', name: 'event', direction: 'backward', when: 'на каждое событие' },
      ],
    },
    CHAT,
  );
  const cards = cardsOf(detail, 'messages');

  expect(cards.map(headOf)).toEqual([
    ['subscribe', UP],
    ['subscribed', DOWN],
    ['event', DOWN, 'на каждое событие'],
  ]);

  for (const card of cards) {
    const sides = within(card).getByText(/ → /);

    expect(sides.closest('[aria-hidden], [hidden], [role="presentation"]')).toBeNull();
  }
});

describe('the direction is taken from the message itself', () => {
  it.each([
    ['backward', 'forward', [DOWN, UP]],
    ['backward', 'backward', [DOWN, DOWN]],
    ['forward', 'forward', [UP, UP]],
  ])('initial %s, reply %s', async (first, reply, [firstSides, replySides]) => {
    const contract = {
      ...WEBSOCKET_CONTRACT,
      message: { name: 'hello', direction: first },
      replies: [{ id: 'r1', name: 'ack', direction: reply }],
    };
    const text = spec('websocket', contract, CHAT);

    expect(text).toContain(`\n\`hello\` — ${firstSides}\n`);
    expect(text).toContain(`\n\`ack\` — ${replySides}\n`);
    const { detail } = await openDetail('websocket', contract, CHAT);

    expect(cardsOf(detail, 'messages').map(headOf)).toEqual([
      ['hello', firstSides],
      ['ack', replySides],
    ]);
  });
});

it('an unnamed message with sides, a copy button without sides', async () => {
  const { detail } = await openDetail(
    'websocket',
    {
      ...WEBSOCKET_CONTRACT,
      message: { name: '', direction: 'forward' },
      replies: [{ id: 'r1', name: 'Ack', direction: 'backward', example: '{"a":1}' }],
    },
    CHAT,
  );

  expect(cardsOf(detail, 'messages').map(headOf)).toEqual([[UP], ['Ack', DOWN]]);
  const copy = within(detail)
    .getAllByRole('button')
    .map((element) => element.getAttribute('aria-label'));

  expect(copy).toEqual(['Копировать: Пример сообщения, Ack']);
});

it('buttons of equal responses copy their own example, numbers go top to bottom', async () => {
  const { user, detail } = await openDetail(
    'http',
    {
      ...HTTP,
      responses: [
        { id: 'r1', status: 401, example: 'A' },
        { id: 'r2', status: 200, example: 'B' },
        { id: 'r3', status: 200, example: 'C' },
      ],
    },
    { from: 'Web App', to: 'Auth' },
  );
  const buttons = within(detail).getAllByRole('button', { name: /^Копировать/ });

  expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
    'Копировать: Пример тела ответа, 200 (1)',
    'Копировать: Пример тела ответа, 200 (2)',
    'Копировать: Пример тела ответа, 401',
  ]);
  const copied: string[] = [];

  for (const button of buttons) {
    await user.click(button);
    copied.push(await navigator.clipboard.readText());
  }

  expect(copied).toEqual(['B', 'C', 'A']);
});

describe('a node without a name', () => {
  it.each([
    ['empty', ''],
    ['made of spaces', '  '],
  ])('name %s', async (_name, name) => {
    const contract = {
      ...WEBSOCKET_CONTRACT,
      message: { name: 'subscribe', direction: 'forward' },
    };
    const text = spec('websocket', contract, { from: name, to: 'Chat Server' });

    expect(text).toContain('\n`subscribe` — n1 → Chat Server\n');
    const { detail } = await openDetail('websocket', contract, { from: name, to: 'Chat Server' });

    expect(cardsOf(detail, 'messages').map(headOf)).toEqual([['subscribe', 'n1 → Chat Server']]);
    // The id stands in the message row only: the lane of the diagram does not carry it
    expect(count(detail.textContent!, 'n1')).toBe(1);
    expect(count(detail.textContent!, 'Chat Server')).toBeGreaterThan(1);
  });

  it('a node renamed while the detail is open: the sides are new', async () => {
    const contract = {
      ...WEBSOCKET_CONTRACT,
      message: { name: 'subscribe', direction: 'forward' },
    };
    const { store, detail } = await openDetail('websocket', contract, {
      from: '',
      to: 'Chat Server',
    });

    act(() =>
      store.getState().dispatch({ type: 'updateNode', id: 'n1', patch: { name: 'Chat UI' } }),
    );
    await waitFor(() =>
      expect(cardsOf(detail, 'messages').map(headOf)).toEqual([['subscribe', UP]]),
    );
  });
});

describe('200 000 paragraphs do not crash the export', () => {
  const PARAGRAPHS = 200_000;
  const long = `${'а\n\n'.repeat(PARAGRAPHS - 1)}а`;
  const queued: RawRecord = {
    id: 'c1',
    form: 'async',
    name: 'Paid',
    channel: 'o',
    direction: 'forward',
  };

  it.each<[string, string, { contract: RawRecord; target: string }]>([
    [
      'an HTTP contract on an edge',
      'http',
      { contract: { ...HTTP, description: long }, target: 'service' },
    ],
    ['a queue message', 'async', { contract: { ...queued, description: long }, target: 'queue' }],
    [
      'the responsibility on an edge',
      'http',
      { contract: { ...HTTP, responsibility: { to: long } }, target: 'service' },
    ],
    [
      'the responsibility at a queue',
      'async',
      { contract: { ...queued, responsibility: { from: long } }, target: 'queue' },
    ],
    [
      'a 401 response',
      'http',
      {
        contract: { ...HTTP, responses: [{ id: 'r', status: 401, description: long }] },
        target: 'service',
      },
    ],
  ])('in %s', (_name, type, { contract, target }) => {
    const lines = spec(type, contract, { target }).split('\n');

    expect(lines.filter((line) => line === 'а')).toHaveLength(PARAGRAPHS);
  });
});

async function createShopProject(contract: RawRecord) {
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
        nodes: [createNode('n1', 'client', 'Web App'), createNode('n2', 'service', 'Auth Service')],
        edges: [
          { ...createEdge({ id: 'e1', type: 'http', from: 'n1', to: 'n2' }), contractCount: 1 },
        ],
        layout: { nodes: { n1: { x: 0, y: 0 }, n2: { x: 200, y: 0 } }, edges: {} },
      },
    ),
  );
  const file = `${project.dir}/${contractsFileOf(project.manifest.schemas[0]!.file)}`;
  const before = JSON.stringify({
    formatVersion: 1,
    schemaId: added.schema.id,
    edges: { e1: [contract] },
  });

  await storage.putFile(file, before);

  return { storage, project, file, before };
}

async function exportMarkdown(user: UserEvent, storage: MemoryStorage, dir: string) {
  await user.click(await screen.findByTestId('project-row'));
  await user.click(await screen.findByTestId('btn-export'));
  await user.click(await screen.findByTestId('export-run'));
  await screen.findByTestId('export-success');
  const written = await storage.list(`${dir}/export`);
  const markdownFile = written.find((entry) => entry.name.endsWith('.md'))!;

  return storage.readText(`${dir}/export/${markdownFile.name}`);
}

it('the detail and the export do not change the contract, editing goes in file order', async () => {
  const user = userEvent.setup();
  const contract: RawRecord = { ...HTTP, description: 'старое', responses: MIXED };
  const { storage, project, file, before } = await createShopProject(contract);
  const platform = makePlatform(storage);

  render(<App platform={async () => platform} />);

  const markdown = await exportMarkdown(user, storage, project.dir);

  expect(captions(markdown)).toEqual([
    '**Ответы**',
    '**Ответ 200**',
    '**Ответ 200**',
    '**Ответ**',
    '**Ошибки**',
    '**Ответ 400**',
    '**Ответ 401**',
  ]);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  fireEvent.click(await screen.findByTestId('pick-e1'));
  fireEvent.click(await screen.findByTestId('contracts-entry'));
  await user.click(rowButton(await screen.findByTestId('contract-row')));
  const detail = await screen.findByTestId('contract-detail');

  expect(cardsOf(detail, 'errors').map(headOf)).toEqual([['400'], ['401']]);
  await user.keyboard('{Escape}');
  await user.click(rowButton(await screen.findByTestId('contract-row')));
  expect(await storage.readText(file)).toBe(before);

  await user.click(await screen.findByRole('button', { name: 'Изменить' }));
  const codes = screen.getAllByRole<HTMLInputElement>('textbox', { name: 'Код' });

  expect(codes.map((field) => field.value)).toEqual(['401', '200', '', '400', '200']);
  fireEvent.change(screen.getByLabelText('Описание поведения'), { target: { value: 'новое' } });
  fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });
  await waitFor(async () => expect(await storage.readText(file)).not.toBe(before));
  const saved = JSON.parse(await storage.readText(file)) as { edges: Record<string, RawRecord[]> };

  expect(saved.edges['e1']).toEqual([{ ...contract, description: 'новое' }]);
});
