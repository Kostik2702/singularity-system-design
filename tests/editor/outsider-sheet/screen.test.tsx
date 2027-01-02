// The bar about a sheet of a schema outside the project, as the person sees it: the approved words in three languages,
// the name of the schema as written, its place beside the other yellow bar, and the screen with no schema open.
import { act, cleanup, configure, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { stubSheetDom } from '@/canvas/testing/fixtures-dom';
import type { EditorStore } from '@/common/types/editor/store';
import type { Language } from '@/common/types/i18n/languages';
import { setLanguage } from '@/i18n';
import {
  PATH,
  type Stage,
  alerts,
  item,
  remove,
  start,
  statuses,
} from '@tests/editor/foreign-file/screen-room';
import { SCHEMA_A, SCHEMA_B, SCHEMA_D, whole } from '@tests/storage/foreign-file/support';
import { LANGUAGES, say } from '@tests/storage/foreign-file/texts';

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => stubSheetDom());

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(async () => {
  cleanup();
  await setLanguage('ru');
});

const CONTRACTS = 'schemas/a.contracts.json';

/** The store of the open schema, for an edit without a canvas. */
const probe = vi.hoisted(() => ({ store: null as EditorStore | null }));

vi.mock('@/editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/editor')>();

  return {
    ...original,
    EditorProvider: (props: Parameters<typeof original.EditorProvider>[0]) => {
      probe.store = props.store;

      return original.EditorProvider(props);
    },
  };
});

function told(language: Language, { path = PATH, owner = 'Чужая' } = {}): string {
  return say('deletedFileKeptOutsider', language, { name: SCHEMA_A.name, path, owner });
}

async function open({ user }: Stage, name: string): Promise<void> {
  await user.click(within(item(name)).getByText(name));
  await waitFor(() => expect(screen.getByTestId('title-block').textContent).toContain(name));
}

/** B is open, and A is deleted with `content` under the name `file`. */
async function deletedOver(content: string, file = SCHEMA_A.file): Promise<Stage> {
  const stage = await start();

  await open(stage, SCHEMA_B.name);
  await stage.world.put(file, content);
  await remove(stage, SCHEMA_A.name);

  return stage;
}

/** One yellow bar with these words in every language, no red one. */
async function expectBar(words: (language: Language) => string): Promise<void> {
  await waitFor(() => expect(statuses()).toHaveLength(1));

  for (const language of LANGUAGES) {
    await act(async () => {
      await setLanguage(language);
    });

    expect({ yellow: statuses(), red: alerts() }).toEqual({ yellow: [words(language)], red: [] });
  }
}

describe('the words in three languages', () => {
  it.each([SCHEMA_A.file, CONTRACTS])('the name is in the file, left as %s', async (file) => {
    const content = whole('sch_z', 'Чужая');
    const { world } = await deletedOver(content, file);

    await expectBar((language) => told(language, { path: world.path(file) }));
    expect(await world.get(file)).toBe(content);
  });

  it.each([SCHEMA_A.file, CONTRACTS])('no name in the file, left as %s', async (file) => {
    const { world } = await deletedOver(whole('sch_z', ' '), file);

    await expectBar((language) =>
      say('deletedFileKeptNameless', language, { name: SCHEMA_A.name, path: world.path(file) }),
    );
  });
});

describe('the name is shown as written', () => {
  it.each([
    ['markup of i18n and of a page', '{{path}} $t(errors.fileTooNew) "<b>"'],
    ['a line break inside', 'Чу\nжая'],
    ['three hundred letters', 'Ж'.repeat(300)],
    ['the name of the deleted one', SCHEMA_A.name],
  ])('%s', async (_, owner) => {
    await deletedOver(whole('sch_z', owner));

    await expectBar((language) => told(language, { owner }));
  });
});

describe('beside the other bars', () => {
  function bars() {
    return within(screen.getByTestId('warning-bars')).queryAllByRole('status');
  }

  async function saveEdit({ user }: Stage): Promise<void> {
    act(() => {
      probe.store?.getState().dispatch({ type: 'updateNode', id: 'n_1', patch: { name: 'mine' } });
    });

    await user.click(screen.getByTestId('btn-save'));
  }

  it.each([
    ['the copy of a sheet', { closed: 0, left: 1 }],
    ['the file left', { closed: 1, left: 0 }],
  ])('each has a cross of its own: that of %s', async (_, { closed, left }) => {
    const stage = await deletedOver(whole('sch_z', 'Чужая'));
    const own = JSON.parse(await stage.world.get(SCHEMA_B.file)) as object;

    await stage.world.put(SCHEMA_B.file, JSON.stringify({ ...own, 'x-team': 'theirs' }));
    await saveEdit(stage);
    await waitFor(() => expect(bars()).toHaveLength(2));
    const words = statuses();

    expect(words[0]).toContain('.bak.json');
    expect(words[1]).toBe(told('ru'));
    await stage.user.click(
      within(bars()[closed] ?? expect.fail('no bar')).getByRole('button', { name: 'Закрыть' }),
    );

    expect(statuses()).toEqual([words[left]]);
    expect(alerts()).toEqual([]);
  });
});

it('no schema is left to open: one yellow bar over the empty list, closed by its cross', async () => {
  const stage = await start('ru', [SCHEMA_A]);
  const content = whole('sch_z', 'Чужая');

  await stage.world.put(SCHEMA_A.file, content);
  await remove(stage, SCHEMA_A.name);

  await waitFor(() => expect(statuses()).toEqual([told('ru')]));
  expect(screen.queryByTestId('title-block')).toBeNull();
  expect(screen.queryAllByTestId('schema-item')).toEqual([]);
  expect(alerts()).toEqual([]);

  await stage.user.click(screen.getByRole('button', { name: 'Закрыть' }));

  expect(statuses()).toEqual([]);
  expect(await stage.world.get(SCHEMA_A.file)).toBe(content);
});

it('the bar goes with the way to the list of projects and does not come back', async () => {
  const stage = await deletedOver(whole('sch_z', 'Чужая'));

  await waitFor(() => expect(statuses()).toEqual([told('ru')]));
  await stage.user.click(screen.getByRole('button', { name: /К проектам/ }));
  const [row] = await screen.findAllByTestId('project-row');

  expect(screen.queryAllByRole('status')).toEqual([]);
  await stage.user.click(row ?? expect.fail('no project'));
  await waitFor(() => expect(screen.getAllByTestId('schema-item')).toHaveLength(2));
  expect(statuses()).toEqual([]);
  expect(alerts()).toEqual([]);
  expect(await stage.world.names()).toContain('a.json');
  expect((await stage.world.places()).map(([id]) => id)).toEqual([SCHEMA_B.id, SCHEMA_D.id]);
});
