// SSD-790 (tester): S-3 (the export window), S-4 and S-6 (the bars as drawn). The application over a storage in memory;
// texts from ../../storage/foreign-file/texts.ts (approved), tones told by the role: a warning is a `status` in the
// area of the yellow bars, an error is an `alert`.
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../../../src/app/App';
import { stubSheetDom } from '../../../src/canvas/fixtures-dom';
import type { Platform } from '../../../src/common/types/app/platform';
import { AppContextProvider } from '../../../src/features/app-context';
import {
  SETTINGS_DIR,
  SETTINGS_PATH,
  fakeAppContext,
  makePlatform,
} from '../../../src/features/app-context/test-support';
import { ExportDialog } from '../../../src/features/export';
import { initI18n, setLanguage } from '../../../src/i18n';
import { loadSchema } from '../../../src/storage/projects';
import { DEFAULT_SETTINGS, saveSettings } from '../../../src/storage/settings';
import { Tap, ok } from '../../storage/stale-project/support';
import type { World } from '../../storage/stale-project/support';
import { A, B, D, broken, contracts, shop, whole } from '../../storage/foreign-file/support';
import { say } from '../../storage/foreign-file/texts';
import type { Lang } from '../../storage/foreign-file/texts';

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => stubSheetDom());
afterAll(() => void vi.unstubAllGlobals());
afterEach(cleanup);

const PATH = '/work/proj/schemas/a.json';
const KEPT = (lang: Lang) =>
  say('deletedFileKept', lang, { name: 'Заказы', owner: 'Оплата', path: PATH, file: 'b.json' });

const statuses = () =>
  within(screen.getByTestId('warning-bars'))
    .queryAllByRole('status')
    .map((el) => el.textContent);
const alerts = () => screen.queryAllByRole('alert').map((el) => el.textContent);
const item = (name: string) =>
  screen.getAllByTestId('schema-item').find((el) => el.textContent?.includes(name))!;

async function start(language: Lang = 'ru') {
  window.history.replaceState({}, '', '/');
  const w = await shop();

  await w.inner.mkdir(SETTINGS_DIR);
  await saveSettings(w.inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave: false,
    language,
    projectsRoot: w.root,
  });
  const platform: Platform = {
    ...makePlatform(new Tap(w.inner)),
    onCloseRequested: async () => () => undefined,
  };

  render(<App platform={async () => platform} />);
  const user = userEvent.setup();

  await user.click((await screen.findAllByTestId('project-row'))[0]!);
  await waitFor(() => expect(screen.getByTestId('title-block').textContent).toContain('Заказы'));

  return { w, user };
}

type Stage = Awaited<ReturnType<typeof start>>;

async function remove({ user }: Stage, name: string): Promise<void> {
  await user.click(within(item(name)).getByRole('button', { name: 'Удалить схему' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

async function swappedAndDeleted() {
  const s = await start();

  await s.w.swap(A.file, B.file);
  const left = await s.w.get(A.file);

  await remove(s, 'Заказы');
  await waitFor(() => expect(statuses()).toContain(KEPT('ru')));

  return { ...s, left };
}

describe('S-4: the bar as drawn', () => {
  it('no schema open: one yellow bar, no red one', async () => {
    await swappedAndDeleted();
    expect(screen.queryByTestId('title-block')).toBeNull();
    expect(statuses()).toEqual([KEPT('ru')]);
    expect(alerts()).toEqual([]);
  });
  it.each<[string, (w: World) => Promise<unknown>, string]>([
    ['the neighbour opened', async (w) => w.put(A.file, await w.get(B.file)), 'Оплата'],
    ['D open', (w) => w.swap(A.file, B.file), 'Склад'],
  ])('%s: one yellow bar, no red one', async (_name, prepare, after) => {
    const s = await start();

    if (after === 'Склад') {
      await s.user.click(within(item('Склад')).getByText('Склад'));
      await waitFor(() => expect(screen.getByTestId('title-block').textContent).toContain('Склад'));
    }

    await prepare(s.w);
    await remove(s, 'Заказы');
    await waitFor(() => expect(statuses()).toEqual([KEPT('ru')]));
    expect(alerts()).toEqual([]);
    expect(screen.getByTestId('title-block').textContent).toContain(after);
  });
});

describe('S-6: what happens to the bar afterwards', () => {
  it('Close removes it, with no schema open', async () => {
    const s = await swappedAndDeleted();

    await s.user.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(statuses()).toEqual([]);
    expect(alerts()).toEqual([]);
    expect(await s.w.get(A.file)).toBe(s.left);
  });
  it('another language: the same single bar in it', async () => {
    const s = await swappedAndDeleted();

    for (const lang of ['en', 'uk'] as const) {
      await act(async () => void (await setLanguage(lang)));
      expect(statuses()).toEqual([KEPT(lang)]);
      expect(alerts()).toEqual([]);
    }

    await act(async () => void (await setLanguage('ru')));
    expect(await s.w.get(A.file)).toBe(s.left);
  });
  it('B is chosen: the bar gives way to the refusal of B, which names «Заказы»', async () => {
    const s = await swappedAndDeleted();

    await s.user.click(within(item('Оплата')).getByText('Оплата'));
    await waitFor(() =>
      expect(alerts()).toEqual([
        `Не удалось открыть схему «Оплата». ${say('schemaFileOutsider', 'ru', {
          path: '/work/proj/schemas/b.json',
          owner: 'Заказы',
        })}`,
      ]),
    );
    expect(statuses()).toEqual([]);
    expect(await s.w.get(A.file)).toBe(s.left);
  });
  it('B is deleted afterwards: no bar is left', async () => {
    const s = await swappedAndDeleted();

    await remove(s, 'Оплата');
    expect(statuses()).toEqual([]);
  });
});

describe('S-3: exporting the whole project', () => {
  type Row = [string, string, 'markdown' | 'svg', Lang, string];
  const FAILURE: Record<Lang, string> = {
    ru: 'Не удалось выполнить экспорт.',
    en: 'Export failed.',
    uk: 'Не вдалося виконати експорт.',
  };
  const WHOLE: Record<Lang, string> = {
    ru: 'Весь проект',
    en: 'Whole project',
    uk: 'Увесь проєкт',
  };
  const foreign = (lang: Lang) => say('schemaFileForeign', lang, { path: PATH, owner: 'Оплата' });
  const rows: Row[] = [
    ['whole B', whole(B.id, B.name), 'markdown', 'ru', foreign('ru')],
    ['broken B', broken(B.id, B.name), 'svg', 'en', foreign('en')],
    [
      'whole outsider',
      whole('sch_z', 'Чужая'),
      'svg',
      'uk',
      say('schemaFileOutsider', 'uk', { path: PATH, owner: 'Чужая' }),
    ],
    [
      'contracts of B',
      contracts(B.id),
      'markdown',
      'ru',
      say('schemaFileNotThis', 'ru', { path: PATH }),
    ],
    [
      'broken A',
      broken(A.id, A.name),
      'markdown',
      'ru',
      `Проверьте, что файл на месте и доступен для чтения. Файл: ${PATH}`,
    ],
  ];

  it.each(rows)('%s, %s', async (_name, content, format, lang, told) => {
    initI18n(lang);
    const w = await shop();
    const { st, project } = await w.open();
    const current = ok(await loadSchema(st, project, D.id));

    await w.put(A.file, content);
    const before = await w.snap();

    render(
      <AppContextProvider value={fakeAppContext({ storage: st, projectsRoot: w.root })}>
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

    await user.click(await screen.findByRole('radio', { name: WHOLE[lang] }));
    await user.click(screen.getByTestId(`export-format-${format}`));
    st.log = [];
    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(
      `${FAILURE[lang]} ${told}`,
    );
    expect(await w.snap()).toEqual(before);
    expect(st.log.filter((c) => /^(write|mkdir|remove)/.test(c.op))).toEqual([]);
  });
});
