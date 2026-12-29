// SSD-817: requirements that no test held (SSD-794 F1). Expectations are typed from docs/contracts/requirements.md.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '../../../src/common/types/model/contracts/contract';
import { AppContextProvider } from '../../../src/features/app-context';
import { fakeAppContext } from '../../../src/features/app-context/test-support';
import {
  edge,
  mount,
  newStore,
  node,
  rowButton,
  webApi,
} from '../../../src/features/contracts/test-support';
import { EditorScreen } from '../../../src/features/editor/screen/editor-screen';
import { initI18n } from '../../../src/i18n';
import { blankSchema } from '../../../src/model/fixtures';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '../../../src/storage/projects';
import { unwrap } from '../../../src/storage/testing/results';

vi.mock('../../../src/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/canvas')>();
  const { useEditor } = await import('../../../src/editor');

  function Canvas() {
    const select = useEditor((state) => state.select);

    useEffect(() => select({ nodes: [], edges: ['e1'] }), [select]);

    return <div data-testid="canvas" className="react-flow" />;
  }

  return {
    ...original,
    Canvas,
    useCanvasApi: () => ({
      ...original.useCanvasApi(),
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    }),
  };
});

afterEach(cleanup);

describe('FR-10: the contracts view shows neither the diagram list nor the palette', () => {
  const NOW = () => new Date(2020, 0, 2, 12);
  /** Что на листе называется списком схем и палитрой: сколько таких элементов в документе. */
  const leftPanel = () => ({
    diagramList: screen.queryAllByTestId('schema-list').length,
    diagramRows: screen.queryAllByTestId('schema-item').length,
    newDiagram: screen.queryAllByTestId('create-schema').length,
    paletteItems: screen.queryAllByTestId('palette-item').length > 0,
  });
  const ON_SHEET = { diagramList: 1, diagramRows: 2, newDiagram: 1, paletteItems: true };
  const GONE = { diagramList: 0, diagramRows: 0, newDiagram: 0, paletteItems: false };

  it('both are on the sheet, both are gone in the contracts view, both come back with the sheet', async () => {
    initI18n('en');
    const storage = new MemoryStorage();
    const first = unwrap(
      await createSchema(
        storage,
        unwrap(await createProject(storage, '/p', 'Chat', { now: NOW })),
        'Alpha',
        { now: NOW },
      ),
    );
    const second = unwrap(await createSchema(storage, first.project, 'Beta', { now: NOW }));
    const [nodes, edges] = webApi();
    const schema = blankSchema({
      id: first.schema.id,
      name: 'Alpha',
      nodes: [...nodes],
      edges: [...edges],
      layout: {
        nodes: { web: { x: 0, y: 0 }, api: { x: 100, y: 0 } },
        edges: { e1: { waypoints: [] } },
      },
    });
    const project = unwrap(await saveSchema(storage, second.project, schema, { now: NOW }));

    render(
      <AppContextProvider value={fakeAppContext({ storage })}>
        <EditorScreen dir={project.dir} onBack={vi.fn()} />
      </AppContextProvider>,
    );
    fireEvent.click(
      await screen.findByText('Alpha', { selector: '[data-testid="schema-item"] *' }),
    );

    const entry = await screen.findByTestId('contracts-entry');

    expect(leftPanel()).toEqual(ON_SHEET);
    fireEvent.click(entry);
    await screen.findByRole('button', { name: 'Add contract' });
    await waitFor(() => expect(document.querySelector('.react-flow')).toBeNull());
    expect(leftPanel()).toEqual(GONE);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('.react-flow')).not.toBeNull());
    expect(leftPanel()).toEqual(ON_SHEET);
  });
});

function screenWith(contracts: Contract[], type = 'http') {
  const store = newStore(
    [node('web', 'client', 'Web App'), node('api', 'service', 'API')],
    [edge('e1', type, 'web', 'api')],
    { e1: contracts },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' }, { lang: 'ru' });

  return store;
}

async function openDetail(contract: Contract, type = 'http') {
  const user = userEvent.setup();
  const store = screenWith([contract], type);

  await user.click(rowButton(await screen.findByTestId('contract-row')));
  const detail = await screen.findByTestId('contract-detail');

  return { user, store, detail };
}

const base = { id: 'c1', form: 'http', method: 'POST', path: '/login' };
const contract = (extra: Record<string, unknown>) => ({ ...base, ...extra }) as unknown as Contract;
const field = (name: string, type = 'string', description = '') => ({
  id: `p_${name}`,
  name,
  type,
  description,
});

describe('FR-16: the row warns about an example that is not JSON', () => {
  const MARK = 'пример — не JSON';
  const rowOf = async (c: Contract) => {
    screenWith([c]);

    return screen.findByTestId('contract-row');
  };

  it.each([
    ['of the request', { example: '{"login": ' }],
    ['of a response', { responses: [{ id: 'p_r', status: 200, example: 'ok, token' }] }],
  ])('the example %s', async (_name, extra) => {
    expect(within(await rowOf(contract(extra))).getByText(MARK)).not.toBeNull();
  });

  it('examples that are JSON: no warning', async () => {
    const row = await rowOf(
      contract({
        example: '{"login": "a"}',
        responses: [{ id: 'p_r', status: 200, example: '[1, 2]' }],
      }),
    );

    expect(within(row).queryByText(MARK)).toBeNull();
  });
});

describe('FR-30: the responsibility fields name the node and the role', () => {
  it.each([
    ['Отвечает Web App (инициатор)', 'from'],
    ['Отвечает API (поставщик)', 'to'],
  ])('«%s» is a multiline field of the side «%s»', async (label, side) => {
    const { user, store } = await openDetail(contract({}));

    await user.click(screen.getByRole('button', { name: 'Изменить' }));
    const box = await screen.findByRole('textbox', { name: label });

    expect(box.tagName).toBe('TEXTAREA');
    await user.type(box, 'x');
    const phase = store.getState().contracts;

    if (phase.kind !== 'ready') {
      throw new Error(phase.kind);
    }

    expect((phase.doc.edges['e1']![0] as Contract).responsibility).toEqual({ [side]: 'x' });
  });
});

describe('FR-41: a block without fields is not shown in read mode', () => {
  const blocks = (detail: HTMLElement) =>
    within(detail)
      .queryAllByRole('heading', { level: 4 })
      .map((h) => h.textContent);

  it.each([
    ['empty lists', []],
    ['no lists at all', undefined],
  ])('%s: only the blocks that have fields are drawn', async (_name, none) => {
    const { detail } = await openDetail(
      contract({
        pathParams: none,
        query: none,
        headers: none,
        body: [field('login')],
        responses: [{ id: 'p_r', status: 200, headers: none, body: none }],
      }),
    );

    expect(blocks(detail)).toEqual(['Тело запроса']);
    expect(within(detail).getAllByRole('table')).toHaveLength(1);
  });
});

/** jsdom не считает шрифт: моноширинность видна только по утилите `font-mono` на элементе или выше. */
const isMono = (el: Element): boolean => el.closest('.font-mono') !== null;

describe('FR-42: names, types and codes are monospace, descriptions are not', () => {
  it('a field: the name and the type are monospace, the description is not', async () => {
    const { detail } = await openDetail(
      contract({ body: [field('login', 'integer', 'account name')] }),
    );

    expect(isMono(within(detail).getByRole('cell', { name: 'login' }))).toBe(true);
    expect(isMono(within(detail).getByRole('cell', { name: 'integer' }))).toBe(true);
    expect(isMono(within(detail).getByRole('cell', { name: 'account name' }))).toBe(false);
  });

  it.each([
    ['a success code', 200, 'responses'],
    ['an error code', 401, 'errors'],
  ])('%s of HTTP is monospace, its description is not', async (_name, status, section) => {
    const { detail } = await openDetail(
      contract({ responses: [{ id: 'p_r', status, description: 'what it means' }] }),
    );
    const part = within(detail.querySelector<HTMLElement>(`[data-section="${section}"]`)!);

    expect(isMono(part.getByText(String(status)))).toBe(true);
    expect(isMono(part.getByText('what it means'))).toBe(false);
  });
});

describe('FR-46: every response has the blocks «Headers» and «Response body»', () => {
  const full = () =>
    contract({
      responses: [
        { id: 'p_r', status: 200, headers: [field('X-Request-Id')], body: [field('token')] },
      ],
    });

  it('read mode shows both with their fields', async () => {
    const { detail } = await openDetail(full());
    const responses = within(detail.querySelector<HTMLElement>('[data-section="responses"]')!);
    const headers = within(responses.getByRole('region', { name: 'Заголовки' }));

    expect(headers.getByRole('cell', { name: 'X-Request-Id' })).not.toBeNull();
    const body = within(responses.getByRole('region', { name: 'Тело ответа' }));

    expect(body.getByRole('cell', { name: 'token' })).not.toBeNull();
  });

  it('edit mode gives the response both blocks', async () => {
    const { user } = await openDetail(full());

    await user.click(screen.getByRole('button', { name: 'Изменить' }));
    await screen.findByRole('button', { name: 'Готово' });
    const card = within(document.querySelector<HTMLElement>('[data-parts="responses"]')!);
    const headers = within(card.getByRole('region', { name: 'Заголовки' }));

    expect(headers.getByDisplayValue('X-Request-Id')).not.toBeNull();
    const body = within(card.getByRole('region', { name: 'Тело ответа' }));

    expect(body.getByDisplayValue('token')).not.toBeNull();
  });
});
