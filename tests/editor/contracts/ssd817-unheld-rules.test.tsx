// SSD-817: requirements that no test held (SSD-794 F1). Expectations are typed from docs/contracts/requirements.md.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import {
  createEdge,
  mount,
  newStore,
  createNode,
  rowButton,
  webApi,
} from '@/features/contracts/test-support';
import { EditorScreen } from '@/features/editor/screen/editor-screen';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();
  const { useEditor } = await import('@/editor');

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
  const now = () => new Date(2020, 0, 2, 12);
  /** Что на листе называется списком схем и палитрой: сколько таких элементов в документе. */
  const leftPanel = () => ({
    diagramList: screen.queryAllByTestId('schema-list').length,
    diagramRows: screen.queryAllByTestId('schema-item').length,
    newDiagram: screen.queryAllByTestId('create-schema').length,
    paletteItems: screen.queryAllByTestId('palette-item').length > 0,
  });
  const ON_SHEET = { diagramList: 1, diagramRows: 2, newDiagram: 1, paletteItems: true };
  const GONE = { diagramList: 0, diagramRows: 0, newDiagram: 0, paletteItems: false };
  const AT_NOW = { now };

  it('both are on the sheet, both are gone in the contracts view, both come back with the sheet', async () => {
    initI18n('en');
    const storage = new MemoryStorage();
    const created = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }, AT_NOW));
    const first = unwrap(
      await createSchema({ adapter: storage, project: created }, 'Alpha', AT_NOW),
    );
    const second = unwrap(
      await createSchema({ adapter: storage, project: first.project }, 'Beta', { now }),
    );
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
    const project = unwrap(
      await saveSchema({ adapter: storage, project: second.project }, schema, { now }),
    );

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
    [createNode('web', 'client', 'Web App'), createNode('api', 'service', 'API')],
    [createEdge({ id: 'e1', type, from: 'web', to: 'api' })],
    { e1: contracts },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' }, { language: 'ru' });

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

function createContract(extra: Record<string, unknown>) {
  return { ...base, ...extra } as unknown as Contract;
}

function field(name: string, type = 'string', description = '') {
  return {
    id: `p_${name}`,
    name,
    type,
    description,
  };
}

describe('FR-16: the row warns about an example that is not JSON', () => {
  const MARK = 'пример — не JSON';
  const rowOf = async (contract: Contract) => {
    screenWith([contract]);

    return screen.findByTestId('contract-row');
  };

  it.each([
    ['of the request', { example: '{"login": ' }],
    ['of a response', { responses: [{ id: 'p_r', status: 200, example: 'ok, token' }] }],
  ])('the example %s', async (_name, extra) => {
    expect(within(await rowOf(createContract(extra))).getByText(MARK)).not.toBeNull();
  });

  it('examples that are JSON: no warning', async () => {
    const row = await rowOf(
      createContract({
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
    const { user, store } = await openDetail(createContract({}));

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
      .map((element) => element.textContent);

  it.each([
    ['empty lists', []],
    ['no lists at all', undefined],
  ])('%s: only the blocks that have fields are drawn', async (_name, none) => {
    const { detail } = await openDetail(
      createContract({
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
function isMonospace(element: Element): boolean {
  return element.closest('.font-mono') !== null;
}

describe('FR-42: names, types and codes are monospace, descriptions are not', () => {
  it('a field: the name and the type are monospace, the description is not', async () => {
    const { detail } = await openDetail(
      createContract({ body: [field('login', 'integer', 'account name')] }),
    );

    expect(isMonospace(within(detail).getByRole('cell', { name: 'login' }))).toBe(true);
    expect(isMonospace(within(detail).getByRole('cell', { name: 'integer' }))).toBe(true);
    expect(isMonospace(within(detail).getByRole('cell', { name: 'account name' }))).toBe(false);
  });

  it.each([
    ['a success code', 200, 'responses'],
    ['an error code', 401, 'errors'],
  ])('%s of HTTP is monospace, its description is not', async (_name, status, section) => {
    const { detail } = await openDetail(
      createContract({ responses: [{ id: 'p_r', status, description: 'what it means' }] }),
    );
    const part = within(detail.querySelector<HTMLElement>(`[data-section="${section}"]`)!);

    expect(isMonospace(part.getByText(String(status)))).toBe(true);
    expect(isMonospace(part.getByText('what it means'))).toBe(false);
  });
});

describe('FR-46: every response has the blocks «Headers» and «Response body»', () => {
  const full = () =>
    createContract({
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
