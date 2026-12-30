// SSD-882 (tester): the warning about a repeated name under the field of the schema list while the name is being
// written. Expectations come from the scenarios S-1…S-6 and the rules FR-1…FR-4 and G-4 of the ticket.
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import type { EditorStore } from '@/common/types/editor/store';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorProvider } from '@/editor';
import {
  DEFAULT_PROJECTS_ROOT,
  SETTINGS_DIR,
  SETTINGS_PATH,
  makePlatform,
} from '@/features/app-context/test-support';
import { SchemaList } from '@/features/editor/left-panel/schema-list';
import { initI18n } from '@/i18n';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import { TempDisk, calm, putProject } from './reopen/support';
import { mouse } from './stale-project/create-edit';

const probe: { store: EditorStore | null } = { store: null };

vi.mock('@/editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/editor')>();

  return {
    ...original,
    EditorProvider: (props: Parameters<typeof EditorProvider>[0]) => {
      probe.store = props.store;

      return original.EditorProvider(props);
    },
  };
});

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => {
  stubSheetDom();
  window.history.replaceState({}, '', '/');
  initI18n('ru');
});
afterAll(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  cleanup();
  mouse.cancel();
});

const WARNING = 'Схема с таким названием уже есть.';

function field() {
  return screen.getByRole<HTMLInputElement>('textbox');
}

function described() {
  return field().getAttribute('aria-describedby');
}

function rows() {
  return screen.getAllByTestId('schema-item');
}

function rowNames() {
  return rows().map((row) => row.querySelector('[title]')?.getAttribute('title'));
}

/**
 * Everything that happens to the warning from now on: each time a node with its words gets into the document (a
 * frame that lived for one commit too), and each change of `aria-describedby` of any element.
 */
function watch() {
  const inserted: Node[] = [];
  const describedChanges: (string | null)[] = [];
  const removed: Node[] = [];
  const has = (node: Node) => node.textContent?.includes(WARNING) === true;
  const take = (records: MutationRecord[]) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        describedChanges.push(record.oldValue);
      } else if (record.type === 'characterData') {
        if (has(record.target)) {
          inserted.push(record.target);
        }
      } else {
        inserted.push(...[...record.addedNodes].filter(has));
        removed.push(...[...record.removedNodes].filter(has));
      }
    }
  };

  const observer = new MutationObserver(take);

  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-describedby'],
    attributeOldValue: true,
  });

  return () => {
    take(observer.takeRecords());

    return { inserted, removed, describedChanges };
  };
}

// The list alone: the test answers the write and changes the list itself.

function entry(id: string, name: string): ProjectSchemaEntry {
  return {
    id,
    file: `schemas/${id}.json`,
    name,
  };
}

function listOf(...names: string[]) {
  return names.map((name, i) => entry(`sch_${i}`, name));
}

function mount(names: string[]) {
  const answers: ((ok: boolean) => void)[] = [];
  const write = () => new Promise<boolean>((resolve) => answers.push(resolve));
  const props = {
    activeId: 'sch_0',
    onSelect: vi.fn(),
    onCreate: vi.fn(write),
    onRename: vi.fn(write),
    onDelete: vi.fn(),
  };
  const view = render(<SchemaList schemas={listOf(...names)} {...props} />);

  return {
    props,
    list: (schemas: ProjectSchemaEntry[]) =>
      view.rerender(<SchemaList schemas={schemas} {...props} />),
    answer: (ok: boolean) => act(async () => answers.at(-1)!(ok)),
  };
}

async function typeAndEnter(text: string) {
  await userEvent.clear(field());
  await userEvent.keyboard(`${text}{Enter}`);
}

function openCreation() {
  return userEvent.click(screen.getByTestId('create-schema'));
}

/** The precondition of every observation during a write: without it the oracle holds without the fix too. */
function writing(count: number) {
  expect(field().disabled).toBe(true);
  expect(rows()).toHaveLength(count);
}

describe('S-1 the new schema is already in the list, the field says nothing about a repeat', () => {
  it('Enter with spaces around the name, the answer of the write is late', async () => {
    const world = mount(['Alpha', 'Beta']);

    await openCreation();
    await userEvent.clear(field());
    await userEvent.keyboard('  Платежи ');
    const seen = watch();

    await userEvent.keyboard('{Enter}');
    world.list(listOf('Alpha', 'Beta', 'Платежи'));
    writing(3);
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(described()).toBeNull();
    await world.answer(true);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(rows()).toHaveLength(3);
    expect(seen().inserted).toEqual([]);
    expect(seen().describedChanges).toEqual([]);
  });
});

describe('S-2 a real repeat stays through the whole write and is not announced again', () => {
  it('« alpha » beside «Alpha»', async () => {
    const world = mount(['Alpha']);

    await openCreation();
    await userEvent.clear(field());
    await userEvent.keyboard(' alpha ');
    const words = screen.getByRole('status');

    expect(words.textContent).toBe(WARNING);
    const id = described();

    expect(id).toBe(words.id);
    const seen = watch();

    await userEvent.keyboard('{Enter}');
    world.list(listOf('Alpha', 'alpha'));
    writing(2);
    expect(screen.getByRole('status')).toBe(words);
    expect(words.textContent).toBe(WARNING);
    expect(described()).toBe(id);
    expect(seen()).toEqual({ inserted: [], removed: [], describedChanges: [] });
    await world.answer(true);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(world.props.onCreate).toHaveBeenCalledTimes(1);
    expect(world.props.onCreate).toHaveBeenCalledWith('alpha');
  });
});

describe('S-3 the old namesake left the list during the write', () => {
  it('the words stay until the write answers', async () => {
    const world = mount(['Alpha', 'Beta']);

    await openCreation();
    await userEvent.clear(field());
    await userEvent.keyboard('Alpha');
    const words = screen.getByRole('status');

    await userEvent.keyboard('{Enter}');
    world.list([entry('sch_1', 'Beta')]);
    writing(1);
    expect(screen.getByRole('status')).toBe(words);
    expect(words.textContent).toBe(WARNING);
    expect(described()).toBe(words.id);
  });
});

describe('S-4 after a refusal the warning answers the list of now', () => {
  it.each([
    ['Платежи', ['Alpha'], false],
    ['Платежи', ['Alpha', 'Платежи'], true],
    ['Alpha', ['Beta'], false],
  ])('%s, the list became %j: words %s', async (name, list, words) => {
    const world = mount(['Alpha']);

    await openCreation();
    await typeAndEnter(name);
    world.list(listOf(...list));
    expect(field().disabled).toBe(true);
    await world.answer(false);
    expect(field().disabled).toBe(false);
    expect(field().value).toBe(name);
    expect(screen.queryByText(WARNING) !== null).toBe(words);
    expect(described() !== null).toBe(words);
  });
});

describe('S-5 the second sending remembers its own moment', () => {
  it.each([
    ['Alpha', ['Alpha'], 'Платежи', false],
    ['Платежи', ['Alpha', 'Платежи'], 'Платежи', true],
  ])('first %s, then the list %j and %s: words %s', async (first, list, second, words) => {
    const world = mount(['Alpha']);

    await openCreation();
    await typeAndEnter(first);
    world.list(listOf(...list));
    await world.answer(false);
    await waitFor(() => expect(document.activeElement).toBe(field()));

    if (second !== first) {
      await userEvent.clear(field());
      await userEvent.keyboard(second);
    }

    const shown = screen.queryByRole('status');

    expect(shown !== null).toBe(words);
    const id = described();
    const seen = watch();

    await userEvent.keyboard('{Enter}');
    expect(world.props.onCreate).toHaveBeenCalledTimes(2);
    world.list(listOf(...list, second));
    writing(list.length + 1);
    expect(screen.queryByRole('status')).toBe(shown);
    expect(screen.queryByText(WARNING) !== null).toBe(words);
    expect(described()).toBe(id);
    expect(seen()).toEqual({ inserted: [], removed: [], describedChanges: [] });
  });
});

describe('S-6 a renaming warns as before', () => {
  const rename = async (to: string) => {
    const world = mount(['Alpha', 'Beta']);

    await userEvent.click(within(rows()[0]!).getByRole('button', { name: 'Переименовать' }));
    await userEvent.clear(field());
    await userEvent.keyboard(to);

    return world;
  };

  it.each([
    ['ALPHA', false, true],
    ['beta', true, true],
    ['Gamma', false, false],
    ['beta', true, false],
  ])('%s: words %s, the write answers %s', async (to, words, ok) => {
    const world = await rename(to);

    expect(screen.queryByText(WARNING) !== null).toBe(words);
    const seen = watch();

    await userEvent.keyboard('{Enter}');
    world.list(listOf(to, 'Beta'));
    writing(1); // the row under renaming is the field itself
    expect(screen.queryByText(WARNING) !== null).toBe(words);
    expect(described() !== null).toBe(words);
    expect(seen()).toEqual({ inserted: [], removed: [], describedChanges: [] });

    if (!ok) {
      world.list(listOf('Alpha', 'Beta'));
    }

    await world.answer(ok);

    if (ok) {
      expect(screen.queryByRole('textbox')).toBeNull();
    } else {
      expect(field().disabled).toBe(false);
      expect(screen.queryByText(WARNING) !== null).toBe(words);
    }
  });

  it('G-4: a namesake of another window arrives during the write of a renaming: no new words', async () => {
    const world = await rename('Gamma');

    await userEvent.keyboard('{Enter}');
    world.list(listOf('Gamma', 'Beta', 'Gamma'));
    writing(2);
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(described()).toBeNull();
  });
});

// The application itself: the real session, which holds a creation while a button of the mouse is down (SSD-876).

const DIR = `${DEFAULT_PROJECTS_ROOT}/p`;

function settle() {
  return act(() => calm());
}

function shownFields() {
  return screen.queryAllByTestId('schema-name-editor').length;
}

function active() {
  return rows()
    .filter((row) => row.dataset.active === 'true')
    .map((row) => row.querySelector('[title]')!.getAttribute('title'));
}

async function opened() {
  const disk = new TempDisk();

  await disk.inner.mkdir(SETTINGS_DIR);
  await saveSettings(disk.inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave: true,
    language: 'ru',
  });
  await putProject(disk.inner, DIR);
  const platform = makePlatform(disk);

  render(<App platform={async () => platform} />);
  await userEvent.click(await screen.findByTestId('project-row'));
  await screen.findByTestId('title-block');
  await settle();
  await userEvent.click(screen.getByTestId('create-schema'));
  expect(rows()).toHaveLength(2);

  return { disk };
}

function moveNodeOfX() {
  return act(async () => {
    const result = probe.store!.getState().dispatch({
      type: 'moveNodes',
      moves: [{ id: 'n_1', x: 96, y: 96 }],
    } as EditorCommand);

    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
  });
}

describe('S-1 the real session: the new schema is listed while the release of the button is waited for', () => {
  it('Схема 3: a press outside the field, the drag lasts over 1 s', async () => {
    await opened();
    expect(field().value).toBe('Схема 3');
    const seen = watch();
    const input = field();

    await act(async () => {
      mouse.press();
      input.blur();
    });
    await act(async () => {
      mouse.move();
    });
    await moveNodeOfX();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1300)));

    expect(shownFields()).toBe(1);
    writing(3);
    expect(rowNames()).toEqual(['X', 'Y', 'Схема 3']);
    expect(active()).toEqual(['X']);
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(described()).toBeNull();

    await act(async () => {
      mouse.release();
      await calm();
    });
    await previousStays('Схема 3', seen);
  });

  it.each([
    ['the drag ends before the write answers', true],
    ['the drag ends after the write answers', false],
  ])(
    'Enter, then a node of the previous schema is dragged while the file is written: %s',
    async (_, early) => {
      const { disk } = await opened();

      await userEvent.clear(field());
      await userEvent.keyboard('Платежи');
      const file = disk.hold('writeText', (path) =>
        /\/schemas\/(?![xy]\.json)[^/]*\.json$/.test(path),
      );
      const seen = watch();

      await userEvent.keyboard('{Enter}');
      await act(() => calm());
      expect(file.reached()).toBe(true);
      await act(async () => {
        mouse.press();
        mouse.move();
      });
      await moveNodeOfX();
      writing(2);
      expect(screen.queryByText(WARNING)).toBeNull();

      if (early) {
        await act(async () => mouse.release());
      }

      await act(async () => {
        file.release();
        await calm();
      });

      if (!early) {
        await act(async () => mouse.release());
      }

      await previousStays('Платежи', seen);
    },
  );
});

async function previousStays(name: string, seen: ReturnType<typeof watch>) {
  await waitFor(() => expect(shownFields()).toBe(0));
  await settle();
  expect(rowNames()).toEqual(['X', 'Y', name]);
  expect(active()).toEqual(['X']);
  expect(probe.store!.getState().schema.layout.nodes.n_1).toEqual({ x: 96, y: 96 });
  expect(seen().inserted).toEqual([]);
  expect(seen().describedChanges).toEqual([]);
}
