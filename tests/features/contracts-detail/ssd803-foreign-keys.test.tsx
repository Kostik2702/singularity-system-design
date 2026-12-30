// SSD-803: a key of an error row that the form does not know, in the real app (project list -> editor -> contracts ->
// detail, the storage in memory; only the sheet is replaced). Expectations come from FR-3, FR-5 and S-1, S-9…S-11.
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import { useEditor } from '@/editor';
import {
  DEFAULT_PROJECTS_ROOT,
  makePlatform,
  SETTINGS_PATH,
} from '@/features/app-context/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { unwrap } from '@/storage/testing/results';

// SSD-936: окна «Экспорт» и «Настройки» читают свой код при первом открытии; на медленной машине это дольше 1 с.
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

type Raw = Record<string, unknown>;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const BASES: Record<string, Raw> = {
  data: { id: 'c', form: 'data', operation: 'read', object: 'users' },
  async: { id: 'c', form: 'async', name: 'Created', channel: 'orders', direction: 'forward' },
  websocket: { id: 'c', form: 'websocket', message: { name: 'ping', direction: 'forward' } },
  generic: { id: 'c', form: 'generic', operation: 'resize' },
};
const GRPC: Raw = { id: 'c', form: 'grpc', service: 'S', method: 'M', call: 'unary' };
const VALUES: unknown[] = [404, '404', null, { a: 1 }, [{ a: 1 }, 'NOT_FOUND'], true];

/** A project of the schemas «Заказы» and «Склад», each with one edge; the contracts by schema. */
async function seed(...contracts: Raw[][]) {
  const storage = new MemoryStorage();

  await storage.mkdir('/config/app');
  await saveSettings(storage, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    language: 'ru',
    autosave: false,
  });
  await storage.mkdir(DEFAULT_PROJECTS_ROOT);
  let project = unwrap(await createProject(storage, { root: DEFAULT_PROJECTS_ROOT, name: 'Shop' }));
  const files: { path: string; text: string }[] = [];

  for (const [i, name] of ['Заказы', 'Склад'].entries()) {
    const list = contracts[i] ?? [];
    const added = unwrap(await createSchema({ adapter: storage, project }, name));

    project = unwrap(
      await saveSchema(
        { adapter: storage, project: added.project },
        {
          ...added.schema,
          nodes: [
            { id: 'a', type: 'service', name: 'A' },
            { id: 'b', type: 'service', name: 'B' },
          ],
          edges: [
            {
              id: 'e1',
              type: 'http',
              from: { node: 'a' },
              to: { node: 'b' },
              ...(list.length === 0 ? {} : { contractCount: list.length }),
            },
          ],
          layout: { nodes: { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } }, edges: {} },
        },
      ),
    );

    if (list.length === 0) {
      continue;
    }

    const path = `${project.dir}/${contractsFileOf(project.manifest.schemas[i]!.file)}`;
    const text = JSON.stringify({
      formatVersion: 1,
      schemaId: added.schema.id,
      edges: { e1: list },
    });

    storage.putFile(path, text);
    files.push({ path, text });
  }

  return { storage, project, files };
}

function user() {
  return userEvent.setup();
}

/** The failure of a screen (the boundary of the app) or of the contracts view, by role: both are alerts. */
function failure() {
  return screen.queryByRole('alert');
}

async function openProject(storage: MemoryStorage) {
  const platform = makePlatform(storage);

  render(<App platform={async () => platform} />);
  await user().click(await screen.findByTestId('project-row'));
  await screen.findByTestId('title-block');
}

async function openDetail(storage: MemoryStorage) {
  await openProject(storage);
  fireEvent.click(await screen.findByTestId('pick-e1'));
  fireEvent.click(await screen.findByTestId('contracts-entry'));
  const row = await screen.findByTestId('contract-row');

  await user().click(row.querySelector<HTMLElement>('[data-row-key]')!);
  // the detail, or what is on the screen when it cannot be drawn
  await waitFor(() => expect(screen.queryByTestId('contract-detail') ?? failure()).not.toBeNull());
  expect(
    failure()?.textContent ?? null,
    'the detail is drawn, no failure on the screen',
  ).toBeNull();

  return screen.getByTestId('contract-detail');
}

/** The cells of the errors table of the detail, row by row. */
function errorCells(detail: HTMLElement): string[][] {
  const section = detail.querySelector<HTMLElement>('[data-section="errors"]');

  expect(section, 'the section of errors').not.toBeNull();

  return within(section!)
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...row.children].map((cell) => cell.textContent ?? ''));
}

describe('SSD-803 S-9: the detail does not show a foreign status', () => {
  const cases = Object.keys(BASES).flatMap((form) => VALUES.map((value) => ({ form, value })));

  it.each(cases)('$form, status $value', async ({ form, value }) => {
    const row = { id: 'e1', status: value, description: 'нет' };
    const { storage } = await seed([{ ...BASES[form], errors: [row] }]);
    const detail = await openDetail(storage);

    expect(errorCells(detail)).toEqual([['', 'нет']]);
  });

  it('control: the own code is shown next to a foreign status', async () => {
    const row = { id: 'e1', code: 'E_SIZE', status: { a: 1 }, description: 'велик' };
    const { storage } = await seed([{ ...BASES['generic'], errors: [row] }]);

    expect(errorCells(await openDetail(storage))).toEqual([['E_SIZE', 'велик']]);
  });
});

it.each([['5'], [{ a: 1 }], [[{ a: 1 }]], [5], [null], ['']])(
  'SSD-803 S-10: the detail of gRPC shows the status, not the foreign code %j',
  async (code) => {
    const row = { id: 'e1', status: 'ABORTED', code, description: 'сбой' };
    const { storage } = await seed([{ ...GRPC, errors: [row] }]);
    const detail = await openDetail(storage);

    expect(errorCells(detail)).toEqual([['ABORTED', 'сбой']]);
  },
);

describe('SSD-803 S-11: an edit of another place keeps the foreign key on the disk', () => {
  const generic = (value: unknown): Raw => ({
    ...BASES['generic'],
    errors: [{ id: 'e1', status: value, description: 'нет' }],
  });
  const socket: Raw = {
    ...BASES['websocket'],
    message: { name: 'ping', direction: 'forward', when: { a: 1 } },
    errors: [{ id: 'e1', status: [{ a: 1 }], description: 'нет' }],
  };

  it.each([
    ['generic, an object', generic({ a: 1 })],
    ['generic, null', generic(null)],
    ['websocket, a list and `when` of the first message', socket],
  ])('%s', async (_name, contract) => {
    const { storage, files } = await seed([contract]);

    await openDetail(storage);
    await user().click(await screen.findByRole('button', { name: 'Изменить' }));
    fireEvent.change(screen.getByLabelText('Описание поведения'), { target: { value: 'новое' } });
    expect(await storage.readText(files[0]!.path)).toBe(files[0]!.text);
    fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });
    await waitFor(async () =>
      expect(await storage.readText(files[0]!.path)).not.toBe(files[0]!.text),
    );
    const saved = JSON.parse(await storage.readText(files[0]!.path)) as {
      edges: Record<string, Raw[]>;
    };

    expect(saved.edges['e1']).toEqual([{ ...contract, description: 'новое' }]);
    // a new run of the app reads what was written
    cleanup();
    const detail = await openDetail(storage);

    expect(within(detail).getByText('новое')).toBeTruthy();
    expect(errorCells(detail)).toEqual([['', 'нет']]);
  });
});

it('SSD-803 S-1: one unusual row in a schema that is not open does not lose the export of the project', async () => {
  const row = { id: 'e1', status: 404, description: 'нет' };
  const { storage, project, files } = await seed(
    [{ ...BASES['generic'], title: 'Свой' }],
    [
      { ...BASES['data'], title: 'Остатки', errors: [row] },
      { ...BASES['generic'], id: 'c2', title: 'Соседний' },
    ],
  );

  await openProject(storage);
  await user().click(await screen.findByTestId('btn-export'));
  await user().click(await screen.findByRole('radio', { name: /Весь проект/ }));
  await user().click(screen.getByTestId('export-run'));
  await waitFor(() =>
    expect(
      screen.queryByTestId('export-success') ?? screen.queryByTestId('export-error'),
    ).not.toBeNull(),
  );
  expect(screen.queryByTestId('export-error')?.textContent ?? null, 'the export error').toBeNull();
  const listed = screen.getAllByTestId('export-result-file').map((element) => element.textContent);

  expect(listed).toHaveLength(3);
  expect(listed[2]).toContain('index.md');
  const stem = (i: number) => project.manifest.schemas[i]!.file.replace(/^.*\/|\.json$/g, '');
  const store = await storage.readText(`${project.dir}/export/${stem(1)}.md`);

  expect(store).toContain('Остатки');
  expect(store).toContain('Соседний');
  expect(store.split('\n')).toContain('|  | нет |');
  expect(await storage.readText(`${project.dir}/export/${stem(0)}.md`)).toContain('Свой');

  for (const file of files) {
    expect(await storage.readText(file.path)).toBe(file.text);
  }

  expect(files).toHaveLength(2);
});
