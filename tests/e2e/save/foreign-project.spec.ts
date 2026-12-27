/// <reference lib="dom" />
// SSD-799 (tester): what the person sees when the folder of the open project holds another project: S-15, S-16, S-17,
// S-19, S-21 and the export. The page is the built application with a fake Tauri (../platform/support.ts), so the folder
// is taken away whole and the window can be closed. The texts are those the owner approved on 27.12, typed by hand.
import { expect, test, type Page } from '@playwright/test';
import { clickEdge, enterContracts } from '../contracts/support/world';
import {
  APP_URL,
  buildPage,
  diskFiles,
  expectFakeComplete,
  fakeTauri,
  requestClose,
  serveBuilt,
} from '../platform/support';
import { alerts, expectState, schemaItem, tid } from './support';

const ROOT = '/home/user/Documents/singularity-system-design';
const DIR = `${ROOT}/chat`;
const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';
const MANIFEST = `${DIR}/project.json`;
type Lang = 'ru' | 'en' | 'uk';
type Files = Record<string, string>;

const T: Record<Lang, Record<string, string>> = {
  ru: {
    reason: `В этой папке теперь другой проект, поэтому приложение ничего в неё не записало. Несохранённые правки, если они есть, остались только в этом окне. Чтобы сохранить их, переименуйте новую папку, верните на её место прежнюю и нажмите «Сохранить». Чтобы работать с новым проектом, вернитесь к списку проектов и откройте его. Файл: ${MANIFEST}`,
    failed: 'Не удалось сохранить схему. Правки остались несохранёнными.',
    discard: 'Не сохранять',
    exportFailed: 'Не удалось выполнить экспорт.',
    startOver: 'Начать заново',
    toSchema: 'К схеме',
    whole: 'Весь проект',
    current: 'Текущая схема',
  },
  en: {
    reason: `This folder now holds a different project, so the app wrote nothing to it. Any unsaved changes exist only in this window. To save them, rename the new folder, put the original one back in its place and press Save. To work with the new project, go back to the project list and open it. File: ${MANIFEST}`,
    failed: 'Could not save the diagram. The changes are still unsaved.',
    discard: "Don't save",
    exportFailed: 'Export failed.',
    startOver: 'Start over',
    toSchema: 'Back to schema',
    whole: 'Whole project',
    current: 'Current diagram',
  },
  uk: {
    reason: `У цій папці тепер інший проєкт, тому застосунок нічого до неї не записав. Незбережені зміни, якщо вони є, залишилися лише в цьому вікні. Щоб зберегти їх, перейменуйте нову папку, поверніть на її місце попередню й натисніть «Зберегти». Щоб працювати з новим проєктом, поверніться до списку проєктів і відкрийте його. Файл: ${MANIFEST}`,
    failed: 'Не вдалося зберегти схему. Зміни залишилися незбереженими.',
    discard: 'Не зберігати',
    exportFailed: 'Не вдалося виконати експорт.',
    startOver: 'Почати заново',
    toSchema: 'До схеми',
    whole: 'Увесь проєкт',
    current: 'Поточна схема',
  },
};
const LANGS = ['ru', 'en', 'uk'] as const;
/** The advice of the other errors and the inner code: none of it may be told about a living file. */
const WRONG =
  /project_mismatch|Восстановите|удалите|доступна для записи|Restore|delete|writable|Відновіть|видаліть|доступна для запису/i;

const project = (id: string, schemas: [string, string, string][]) =>
  JSON.stringify({
    formatVersion: 1,
    id,
    name: 'Chat',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    schemas: schemas.map(([sid, name, file]) => ({ id: sid, name, file })),
  });
const sheet = (id: string, name: string, node: string, contractCount = 0) =>
  JSON.stringify({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes: [
      { id: 'n_1', type: 'client', name: node },
      { id: 'n_2', type: 'service', name: 'Billing' },
    ],
    edges: [
      {
        id: 'e_1',
        type: 'http',
        from: { node: 'n_1' },
        to: { node: 'n_2' },
        ...(contractCount > 0 ? { contractCount } : {}),
      },
    ],
    layout: {
      nodes: { n_1: { x: 120, y: 120 }, n_2: { x: 480, y: 120 } },
      edges: { e_1: { waypoints: [] } },
    },
  });
const contracts = (schemaId: string, path: string) =>
  JSON.stringify({
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path }] },
  });
const OLD: Files = {
  [MANIFEST]: project('prj_old', [
    ['sch_x', 'Xray', 'schemas/x.json'],
    ['sch_z', 'Zulu', 'schemas/z.json'],
  ]),
  [`${DIR}/schemas/x.json`]: sheet('sch_x', 'Xray', 'Web App', 1),
  [`${DIR}/schemas/x.contracts.json`]: contracts('sch_x', '/mine'),
  [`${DIR}/schemas/z.json`]: sheet('sch_z', 'Zulu', 'Zed'),
};
const NEW: Files = {
  [MANIFEST]: project('prj_new', [['sch_y', 'Yoke', 'schemas/x.json']]),
  [`${DIR}/schemas/x.json`]: sheet('sch_y', 'Yoke', 'Yard', 1),
  [`${DIR}/schemas/x.contracts.json`]: contracts('sch_y', '/theirs'),
};

type Fake = Window & {
  __FAKE_TAURI__: { destroyed: number; put(path: string, text: string): void };
  __TAURI_INTERNALS__: { invoke(cmd: string, args: unknown): Promise<unknown> };
};
let built = '';
test.use({ colorScheme: 'light' });
test.beforeAll(async () => {
  test.setTimeout(180_000);
  built = await buildPage();
});

const folder = async (page: Page): Promise<Files> =>
  Object.fromEntries(Object.entries(await diskFiles(page)).filter(([p]) => p.startsWith(DIR)));
/** The folder goes away whole and one with these files takes its place; gives what lay there. */
async function swap(page: Page, files: Files): Promise<Files> {
  const was = await folder(page);
  await page.evaluate(
    async ([dir, all]) => {
      const w = window as unknown as Fake;
      await w.__TAURI_INTERNALS__.invoke('remove_entry', { path: dir });
      for (const [path, text] of Object.entries(all)) w.__FAKE_TAURI__.put(path, text);
    },
    [DIR, files] as const,
  );
  expect(await folder(page)).toEqual(files);
  return was;
}
/** The window with X of the old project open. */
async function openOld(page: Page, language: Lang, autosave = true): Promise<void> {
  await serveBuilt(page, built);
  await fakeTauri(page);
  const start: Files = {
    ...OLD,
    [SETTINGS_FILE]: JSON.stringify({ formatVersion: 1, language, autosave }),
  };
  await page.addInitScript((files) => {
    const w = window as unknown as Fake;
    for (const [path, text] of Object.entries(files)) w.__FAKE_TAURI__.put(path, text);
  }, start);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(APP_URL);
  await tid(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await schemaItem(page, 'Xray').click();
  await expect(tid(page, 'canvas-node').filter({ hasText: 'Web App' })).toBeVisible();
  await expectState(page, 'saved');
}
async function moveNode(page: Page, name = 'Web App'): Promise<void> {
  await tid(page, 'canvas-node').filter({ hasText: name }).click();
  await page.keyboard.press('ArrowRight');
}
/** The red strip says the reason in the words of the owner and nothing of the usual advice. */
async function told(page: Page, lang: Lang): Promise<void> {
  const strip = alerts(page).filter({ hasText: T[lang].reason! });
  await expect(strip.first()).toBeVisible({ timeout: 10_000 });
  for (const text of await alerts(page).allInnerTexts()) expect(text).not.toMatch(WRONG);
}
const destroyed = (page: Page) =>
  page.evaluate(() => (window as unknown as Fake).__FAKE_TAURI__.destroyed);

const ACTIONS: Record<string, (page: Page) => Promise<void>> = {
  async 'двигает узел и ждёт автосохранения'(page) {
    await moveNode(page);
    await expectState(page, 'error', 10_000);
  },
  async 'создаёт схему'(page) {
    await tid(page, 'create-schema').click();
    await page.getByRole('textbox', { name: 'Название схемы' }).fill('Whisky');
    await page.keyboard.press('Enter');
  },
  async 'переименовывает схему'(page) {
    await schemaItem(page, 'Zulu').hover();
    await schemaItem(page, 'Zulu')
      .getByRole('button', { name: 'Переименовать', exact: true })
      .click();
    await page.getByRole('textbox', { name: 'Название схемы' }).fill('Zero');
    await page.keyboard.press('Enter');
  },
  async 'удаляет схему'(page) {
    await schemaItem(page, 'Zulu').hover();
    await schemaItem(page, 'Zulu').getByRole('button', { name: 'Удалить схему' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
  },
  async 'открывает Z щелчком в списке'(page) {
    await schemaItem(page, 'Zulu').click();
  },
};
for (const [lang, action] of [
  ...Object.keys(ACTIONS).map((a) => ['ru', a] as const),
  ['en', 'двигает узел и ждёт автосохранения'] as const,
  ['uk', 'двигает узел и ждёт автосохранения'] as const,
]) {
  test(`S-15 ${lang}: человек ${action}, полоса называет другой проект`, async ({ page }) => {
    await openOld(page, lang);
    await swap(page, NEW);
    await ACTIONS[action]!(page);
    await told(page, lang);
    expect(await folder(page)).toEqual(NEW);
    // a refused rename leaves the field open with what was typed; the name behind it is the former one
    if (action === 'переименовывает схему') await page.keyboard.press('Escape');
    await expect(schemaItem(page, 'Xray')).toHaveCount(1);
    await expect(schemaItem(page, 'Zulu')).toHaveCount(1);
    await expect(tid(page, 'schema-item')).toHaveCount(2);
    await expectFakeComplete(page);
  });
}

for (const lang of LANGS) {
  test(`S-16 ${lang}: вопрос при уходе, «Не сохранять», S-21 новый проект живёт своей жизнью`, async ({
    page,
  }) => {
    await openOld(page, lang);
    await swap(page, NEW);
    await moveNode(page);
    await tid(page, 'btn-back').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toHaveText(`${T[lang].failed} ${T[lang].reason}`);
    await expect(tid(page, 'leave-discard')).toHaveText(T[lang].discard!);
    await tid(page, 'leave-discard').click();
    const row = tid(page, 'project-row').filter({ hasText: 'Chat' });
    await expect(row).toHaveCount(1);
    await page.clock.install();
    await page.clock.runFor(3000);
    expect(await folder(page)).toEqual(NEW);

    await row.click();
    await expect(tid(page, 'canvas-node').filter({ hasText: 'Yard' })).toBeVisible();
    await expect(tid(page, 'schema-item')).toHaveCount(1);
    await expect(schemaItem(page, 'Yoke')).toHaveCount(1);
    await moveNode(page, 'Yard');
    await page.clock.runFor(3000);
    const x = async () => {
      const files = await folder(page);
      const doc = JSON.parse(files[`${DIR}/schemas/x.json`]!) as {
        id: string;
        layout: { nodes: { n_1: { x: number } } };
      };
      return { id: doc.id, moved: doc.layout.nodes.n_1.x > 120 };
    };
    await expect.poll(x).toEqual({ id: 'sch_y', moved: true });
    await expectState(page, 'saved');
    const files = await folder(page);
    expect(Object.keys(files).sort()).toEqual(Object.keys(NEW).sort());
    expect(JSON.parse(files[MANIFEST]!)).toMatchObject({
      id: 'prj_new',
      schemas: [{ id: 'sch_y' }],
    });
    await expectFakeComplete(page);
  });

  test(`S-16 ${lang}: вопрос при закрытии окна`, async ({ page }) => {
    await openOld(page, lang);
    await swap(page, NEW);
    await moveNode(page);
    await requestClose(page);
    await expect(tid(page, 'close-guard-dialog')).toBeVisible();
    const alert = page.getByRole('dialog').getByRole('alert');
    await expect(alert).toHaveText(`${T[lang].failed} ${T[lang].reason}`);
    expect(await destroyed(page)).toBe(0);
    await tid(page, 'close-guard-discard').click();
    await expect.poll(() => destroyed(page)).toBe(1);
    expect(await folder(page)).toEqual(NEW);
    await expectFakeComplete(page);
  });

  test(`S-17 ${lang}: «Начать заново» называет причину`, async ({ page }) => {
    await openOld(page, lang);
    await swap(page, NEW);
    await clickEdge(page, 'e_1');
    await enterContracts(page);
    await expect(tid(page, 'contracts-block-text')).toBeVisible();
    const view = tid(page, 'contracts-view');
    await expect(view).not.toContainText(T[lang].reason!);
    await view.getByRole('button', { name: T[lang].startOver!, exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: T[lang].startOver!, exact: true })
      .click();
    await expect(view).toContainText(T[lang].reason!);
    await expect(tid(page, 'contracts-block-text')).toBeVisible();
    await expect(view).not.toContainText('project_mismatch');
    expect(await folder(page)).toEqual(NEW);
    await view.getByRole('button', { name: T[lang].toSchema!, exact: true }).first().click();
    await expect(tid(page, 'canvas-node').filter({ hasText: 'Web App' })).toBeVisible();
    await expectFakeComplete(page);
  });

  test(`G-22 ${lang}: экспорт: весь проект отказывает с причиной, открытая схема выгружается`, async ({
    page,
  }) => {
    await openOld(page, lang);
    // the contracts of X are in the window: its Markdown needs nothing from the folder
    await clickEdge(page, 'e_1');
    await enterContracts(page);
    await expect(tid(page, 'contracts-view')).toContainText('/mine');
    await swap(page, NEW);
    const before = await diskFiles(page);
    const run = async (scope: string) => {
      await tid(page, 'btn-export').first().click();
      await expect(tid(page, 'export-folder')).not.toBeEmpty();
      await tid(page, 'export-scope').getByText(T[lang][scope]!, { exact: true }).click();
      await tid(page, 'export-format-markdown').click();
      await tid(page, 'export-run').click();
    };
    await run('whole');
    await expect(tid(page, 'export-error')).toContainText(
      `${T[lang].exportFailed} ${T[lang].reason}`,
      { timeout: 30_000 },
    );
    expect((await tid(page, 'export-error').innerText()).match(WRONG)).toBeNull();
    expect(await folder(page)).toEqual(NEW);
    const added = async () =>
      Object.keys(await diskFiles(page)).filter((p) => !(p in before) && p.endsWith('.md'));
    expect(await added()).toEqual([]);
    await tid(page, 'export-cancel').click();
    await run('current');
    await expect(tid(page, 'export-result')).toBeVisible({ timeout: 30_000 });
    await expect(tid(page, 'export-error')).toHaveCount(0);
    const [file, ...rest] = await added();
    expect(rest).toEqual([]);
    expect((await diskFiles(page))[file!]).toContain('/mine');
    // the folder of the export is the choice of the person; what the other project has is as it was
    expect(await folder(page)).toMatchObject(NEW);
    await expectFakeComplete(page);
  });

  test(`${lang}: автосохранение выключено: «Сохранить» в вопросе, причина на листе, папку вернули`, async ({
    page,
  }) => {
    await openOld(page, lang, false);
    const was = await swap(page, NEW);
    await moveNode(page);
    await expectState(page, 'dirty');
    await tid(page, 'btn-back').click();
    await expect(tid(page, 'leave-discard')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
    await tid(page, 'leave-save').click();
    await expectState(page, 'error');
    await told(page, lang);
    expect(await folder(page)).toEqual(NEW);

    await swap(page, was);
    await tid(page, 'btn-save').click();
    await expectState(page, 'saved');
    await expect(alerts(page).filter({ hasText: T[lang].reason! })).toHaveCount(0);
    const files = await folder(page);
    expect(Object.keys(files).sort()).toEqual(Object.keys(OLD).sort());
    expect(JSON.parse(files[MANIFEST]!)).toMatchObject({ id: 'prj_old' });
    const doc = JSON.parse(files[`${DIR}/schemas/x.json`]!) as {
      id: string;
      layout: { nodes: { n_1: { x: number } } };
    };
    expect(doc.id).toBe('sch_x');
    expect(doc.layout.nodes.n_1.x).toBeGreaterThan(120);
    await expectFakeComplete(page);
  });
}
