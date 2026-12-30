// The export window and the bars over a storage in memory. Texts are the approved ones of the storage tests; a tone is
// told by its role: a warning is a `status` in the yellow bars, an error is an `alert`.
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import { stubSheetDom } from '@/canvas/testing/fixtures-dom';
import type { Platform } from '@/common/types/app/platform';
import { AppContextProvider } from '@/features/app-context';
import {
  SETTINGS_DIR,
  SETTINGS_PATH,
  fakeAppContext,
  makePlatform,
} from '@/features/app-context/test-support';
import { ExportDialog } from '@/features/export';
import { initI18n, setLanguage } from '@/i18n';
import { loadSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { Tap, ok } from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import {
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  broken,
  contracts,
  shop,
  whole,
} from '@tests/storage/foreign-file/support';
import { say } from '@tests/storage/foreign-file/texts';
import type { Language } from '@/common/types/i18n/languages';

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => stubSheetDom());

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(cleanup);

const PATH = '/work/proj/schemas/a.json';

function keptText(language: Language) {
  return say('deletedFileKept', language, {
    name: 'Заказы',
    owner: 'Оплата',
    path: PATH,
    file: 'b.json',
  });
}

function statuses() {
  return within(screen.getByTestId('warning-bars'))
    .queryAllByRole('status')
    .map((element) => element.textContent);
}

function alerts() {
  return screen.queryAllByRole('alert').map((element) => element.textContent);
}

function item(name: string) {
  return screen
    .getAllByTestId('schema-item')
    .find((element) => element.textContent?.includes(name))!;
}

async function start(language: Language = 'ru') {
  window.history.replaceState({}, '', '/');
  const world = await shop();

  await world.inner.mkdir(SETTINGS_DIR);
  await saveSettings(world.inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave: false,
    language,
    projectsRoot: world.root,
  });
  const platform: Platform = {
    ...makePlatform(new Tap(world.inner)),
    onCloseRequested: async () => () => undefined,
  };

  render(<App platform={async () => platform} />);
  const user = userEvent.setup();

  await user.click((await screen.findAllByTestId('project-row'))[0]!);
  await waitFor(() => expect(screen.getByTestId('title-block').textContent).toContain('Заказы'));

  return { world, user };
}

type Stage = Awaited<ReturnType<typeof start>>;

async function remove({ user }: Stage, name: string): Promise<void> {
  await user.click(within(item(name)).getByRole('button', { name: 'Удалить схему' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

async function swappedAndDeleted() {
  const stage = await start();

  await stage.world.swap(SCHEMA_A.file, SCHEMA_B.file);
  const left = await stage.world.get(SCHEMA_A.file);

  await remove(stage, 'Заказы');
  await waitFor(() => expect(statuses()).toContain(keptText('ru')));

  return { ...stage, left };
}

describe('the bar as drawn', () => {
  it('no schema open: one yellow bar, no red one', async () => {
    await swappedAndDeleted();
    expect(screen.queryByTestId('title-block')).toBeNull();
    expect(statuses()).toEqual([keptText('ru')]);
    expect(alerts()).toEqual([]);
  });

  it.each<[string, (world: World) => Promise<unknown>, string]>([
    [
      'the neighbour opened',
      async (world) => world.put(SCHEMA_A.file, await world.get(SCHEMA_B.file)),
      'Оплата',
    ],
    ['D open', (world) => world.swap(SCHEMA_A.file, SCHEMA_B.file), 'Склад'],
  ])('%s: one yellow bar, no red one', async (_name, prepare, after) => {
    const stage = await start();

    if (after === 'Склад') {
      await stage.user.click(within(item('Склад')).getByText('Склад'));
      await waitFor(() => expect(screen.getByTestId('title-block').textContent).toContain('Склад'));
    }

    await prepare(stage.world);
    await remove(stage, 'Заказы');
    await waitFor(() => expect(statuses()).toEqual([keptText('ru')]));
    expect(alerts()).toEqual([]);
    expect(screen.getByTestId('title-block').textContent).toContain(after);
  });
});

describe('what happens to the bar afterwards', () => {
  it('Close removes it, with no schema open', async () => {
    const stage = await swappedAndDeleted();

    await stage.user.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(statuses()).toEqual([]);
    expect(alerts()).toEqual([]);
    expect(await stage.world.get(SCHEMA_A.file)).toBe(stage.left);
  });

  it('another language: the same single bar in it', async () => {
    const stage = await swappedAndDeleted();

    for (const language of ['en', 'uk'] as const) {
      await act(async () => {
        await setLanguage(language);
      });

      expect(statuses()).toEqual([keptText(language)]);
      expect(alerts()).toEqual([]);
    }

    await act(async () => {
      await setLanguage('ru');
    });

    expect(await stage.world.get(SCHEMA_A.file)).toBe(stage.left);
  });

  it('B is chosen: the bar gives way to the refusal of B, which names "Заказы"', async () => {
    const stage = await swappedAndDeleted();

    await stage.user.click(within(item('Оплата')).getByText('Оплата'));
    await waitFor(() =>
      expect(alerts()).toEqual([
        `Не удалось открыть схему «Оплата». ${say('schemaFileOutsider', 'ru', {
          path: '/work/proj/schemas/b.json',
          owner: 'Заказы',
        })}`,
      ]),
    );
    expect(statuses()).toEqual([]);
    expect(await stage.world.get(SCHEMA_A.file)).toBe(stage.left);
  });

  it('B is deleted afterwards: no bar is left', async () => {
    const stage = await swappedAndDeleted();

    await remove(stage, 'Оплата');
    expect(statuses()).toEqual([]);
  });
});

describe('exporting the whole project', () => {
  type Row = [string, string, ExportedCase];
  const FAILURE: Record<Language, string> = {
    ru: 'Не удалось выполнить экспорт.',
    en: 'Export failed.',
    uk: 'Не вдалося виконати експорт.',
  };
  const WHOLE: Record<Language, string> = {
    ru: 'Весь проект',
    en: 'Whole project',
    uk: 'Увесь проєкт',
  };
  const foreign = (language: Language) =>
    say('schemaFileForeign', language, { path: PATH, owner: 'Оплата' });

  interface ExportedCase {
    format: 'markdown' | 'svg';
    language: Language;
    told: string;
  }

  const rows: Row[] = [
    [
      'the whole file of schema B',
      whole(SCHEMA_B.id, SCHEMA_B.name),
      { format: 'markdown', language: 'ru', told: foreign('ru') },
    ],
    [
      'a broken file of schema B',
      broken(SCHEMA_B.id, SCHEMA_B.name),
      { format: 'svg', language: 'en', told: foreign('en') },
    ],
    [
      'the whole file of an outside schema',
      whole('sch_z', 'Чужая'),
      {
        format: 'svg',
        language: 'uk',
        told: say('schemaFileOutsider', 'uk', { path: PATH, owner: 'Чужая' }),
      },
    ],
    [
      'the contracts file of schema B',
      contracts(SCHEMA_B.id),
      { format: 'markdown', language: 'ru', told: say('schemaFileNotThis', 'ru', { path: PATH }) },
    ],
    [
      'a broken file of schema A',
      broken(SCHEMA_A.id, SCHEMA_A.name),
      {
        format: 'markdown',
        language: 'ru',
        told: `Проверьте, что файл на месте и доступен для чтения. Файл: ${PATH}`,
      },
    ],
  ];

  it.each(rows)('%s', async (_name, content, { format, language, told }) => {
    initI18n(language);
    const world = await shop();
    const { storage, project } = await world.open();
    const current = ok(await loadSchema(storage, project, SCHEMA_D.id));

    await world.put(SCHEMA_A.file, content);
    const before = await world.snap();

    render(
      <AppContextProvider value={fakeAppContext({ storage, projectsRoot: world.root })}>
        <ExportDialog
          open
          onClose={() => undefined}
          project={project}
          schema={current}
          renderer={{ png: async () => new Uint8Array([1]), svg: async () => '<svg/>' }}
        />
      </AppContextProvider>,
    );
    const user = userEvent.setup();

    await user.click(await screen.findByRole('radio', { name: WHOLE[language] }));
    await user.click(screen.getByTestId(`export-format-${format}`));
    storage.log = [];
    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(
      `${FAILURE[language]} ${told}`,
    );
    expect(await world.snap()).toEqual(before);
    expect(storage.log.filter((call) => /^(write|mkdir|remove)/.test(call.op))).toEqual([]);
  });
});
