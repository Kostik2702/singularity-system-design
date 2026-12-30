/// <reference lib="dom" />
// SSD-968 (tester): the words on the screen of the built application with a fake Tauri: the strip of the copy that
// holds another schema's contracts, "Start over" over it, the panel of a foreign file, the three refusals of a taken
// path (S-1, S-4, S-5, S-6). The texts are those of the requirement, typed here. With SHOTS=<dir> the screens are
// saved for the eyes.
import { expect, test, type Page } from '@playwright/test';
import {
  APP_URL,
  buildPage,
  diskFiles,
  fakeTauri,
  putOnDisk,
  serveBuilt,
} from '@tests/e2e/platform/support';
import { expectState, schemaItem, tid } from '@tests/e2e/save/support';
import { LANGS, say, type Lang } from '@tests/editor/session-contracts/ssd968-texts';
import { enterContracts, selectEdge } from './support/world';

const DIR = '/home/user/Documents/singularity-system-design/a-rather-long-folder-name-of-the-shop';
const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';

function at(name: string) {
  return `${DIR}/schemas/${name}`;
}

const MANIFEST = `${DIR}/project.json`;
const PLACE = at('billing.contracts.json');
const ORDERS = 'Orders';
const LONG = `«Заказы» <b>и</b>\n${'склад '.repeat(32)}конец`;
const SHOTS = process.env['SHOTS'];

const TEXTS = {
  ru: {
    add: 'Добавить контракт',
    path: 'Путь',
    drop: 'Начать заново',
    failed: 'Не удалось сохранить контракты схемы.',
  },
  en: {
    add: 'Add contract',
    path: 'Path',
    drop: 'Start over',
    failed: "Could not save the diagram's contracts.",
  },
  uk: {
    add: 'Додати контракт',
    path: 'Шлях',
    drop: 'Почати заново',
    failed: 'Не вдалося зберегти контракти схеми.',
  },
} satisfies Record<Lang, object>;

type Files = Record<string, string>;
type Row = [id: string, name: string, file: string];

function rows(orders: string): Row[] {
  return [
    ['sch_o', orders, 'schemas/orders.json'],
    ['sch_b', 'Billing', 'schemas/billing.json'],
  ];
}

function manifest(list: Row[]) {
  return JSON.stringify({
    formatVersion: 1,
    id: 'prj_shop',
    name: 'Shop',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    schemas: list.map(([id, name, file]) => ({ id, name, file })),
  });
}

function sheet(id: string, name: string) {
  return JSON.stringify({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes: [
      { id: 'n_1', type: 'client', name: `Web ${id}` },
      { id: 'n_2', type: 'service', name: 'Ledger' },
    ],
    edges: [{ id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_2' } }],
    layout: {
      nodes: { n_1: { x: 120, y: 120 }, n_2: { x: 480, y: 120 } },
      edges: { e_1: { waypoints: [] } },
    },
  });
}

function contracts(schemaId: string) {
  return JSON.stringify({
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'a', form: 'http', method: 'GET', path: '/a' }] },
  });
}

type Fake = Window & { __FAKE_TAURI__: { put(path: string, text: string): void } };
let built = '';

test.beforeAll(async () => {
  test.setTimeout(180_000);
  built = await buildPage();
});

async function files(page: Page): Promise<Files> {
  return Object.fromEntries(
    Object.entries(await diskFiles(page)).filter(([key]) => key.startsWith(DIR)),
  );
}

async function copy(page: Page) {
  const found = Object.keys(await files(page)).filter((key) => key.endsWith('.bak.json'));

  expect(found).toHaveLength(1);

  return found[0]!;
}

async function open(
  page: Page,
  lang: Lang,
  theme: 'light' | 'dark',
  orders = ORDERS,
  extra: Files = {},
): Promise<void> {
  await serveBuilt(page, built);
  await fakeTauri(page);
  await page.addInitScript(
    (all) => {
      const testWindow = window as unknown as Fake;

      for (const [path, text] of Object.entries(all)) {
        testWindow.__FAKE_TAURI__.put(path, text);
      }
    },
    {
      [MANIFEST]: manifest(rows(orders)),
      [at('orders.json')]: sheet('sch_o', orders),
      [at('billing.json')]: sheet('sch_b', 'Billing'),
      [SETTINGS_FILE]: JSON.stringify({
        formatVersion: 1,
        language: lang,
        theme,
        autosave: true,
      }),
      ...extra,
    },
  );
  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(APP_URL);
  await tid(page, 'project-row').filter({ hasText: 'Shop' }).click();
  await schemaItem(page, 'Billing').click();
  await expect(tid(page, 'canvas-node').filter({ hasText: 'Web sch_b' })).toBeVisible();
  await selectEdge(page, 'Web sch_b', 'Ledger');
  await enterContracts(page);
}

function view(page: Page) {
  return tid(page, 'contracts-view');
}

async function addContract(page: Page, lang: Lang): Promise<void> {
  await view(page).getByRole('button', { name: TEXTS[lang].add, exact: true }).first().click();
  await page.getByRole('textbox', { name: TEXTS[lang].path, exact: true }).fill('/new');
}

async function shot(page: Page, name: string) {
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  }
}

function panelText(page: Page) {
  return tid(page, 'contracts-block-text');
}

/** «Начать заново» of the panel and of its question. */
async function startOver(page: Page, lang: Lang, name: string): Promise<void> {
  await view(page).getByRole('button', { name: TEXTS[lang].drop }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));

  await shot(page, `${name}-question`);
  await dialog.getByRole('button', { name: TEXTS[lang].drop }).click();
}

for (const lang of LANGS) {
  for (const theme of ['light', 'dark'] as const) {
    test(`S-1 the strip after a write names the owner: ${lang} ${theme}`, async ({ page }) => {
      await open(page, lang, theme, LONG);
      await putOnDisk(page, PLACE, contracts('sch_o'));
      await addContract(page, lang);
      await expectState(page, 'saved', 15_000);
      const path = await copy(page);
      const text = say('editor.screen.alerts.contractsAsideOwner', lang, {
        owner: LONG,
        path,
        file: 'orders.contracts.json',
      });
      const strip = page.getByRole('status').filter({ hasText: path });

      await expect(strip).toHaveCount(1);
      expect(await strip.textContent()).toContain(text);
      await shot(page, `bar-owner-${lang}-${theme}`);
    });

    test(`S-4, S-5 the panel of a foreign file and "Start over": ${lang} ${theme}`, async ({
      page,
    }) => {
      await open(page, lang, theme, LONG, { [PLACE]: contracts('sch_o') });
      await expect(panelText(page)).toBeVisible();
      expect(await panelText(page).locator('p').first().textContent()).toBe(
        say('contracts:blocked.foreign.text', lang, { path: PLACE, owner: LONG.trim() }),
      );
      await shot(page, `panel-owner-${lang}-${theme}`);
      await startOver(page, lang, `panel-owner-${lang}-${theme}`);
      await expect(panelText(page)).toHaveCount(0);
      const path = await copy(page);
      const strip = page.getByRole('status').filter({ hasText: path });

      await expect(strip).toHaveCount(1);
      expect(await strip.textContent()).toContain(
        say('editor.screen.alerts.contractsStartedOverOwner', lang, {
          owner: LONG,
          path,
          file: 'orders.contracts.json',
        }),
      );
      await shot(page, `bar-started-${lang}-${theme}`);
    });

    test(`S-5 the owner has no name, S-2 a file of nobody: ${lang} ${theme}`, async ({ page }) => {
      await open(page, lang, theme, '  ', { [PLACE]: contracts('sch_o') });
      await expect(panelText(page)).toBeVisible();
      expect(await panelText(page).locator('p').first().textContent()).toBe(
        say('contracts:blocked.foreign.textNoOwner', lang, { path: PLACE }),
      );
      await expect(page.locator('body')).not.toContainText('sch_o');
      await shot(page, `panel-noowner-${lang}-${theme}`);
    });

    test(`S-2 the strip about a file of nobody: ${lang} ${theme}`, async ({ page }) => {
      await open(page, lang, theme);
      await putOnDisk(page, PLACE, 'not json');
      await addContract(page, lang);
      await expectState(page, 'saved', 15_000);
      const path = await copy(page);
      const strip = page.getByRole('status').filter({ hasText: path });

      await expect(strip).toHaveCount(1);
      expect(await strip.textContent()).toContain(
        say('editor.screen.alerts.contractsAsideOther', lang, { path }),
      );
      await shot(page, `bar-other-${lang}-${theme}`);
    });

    for (const [variant, file] of [
      ['errors.contractsPathConflict', 'schemas/billing.contracts.json'],
      ['errors.contractsPathConflictContracts', 'schemas/billing'],
    ] as const) {
      test(`S-6 ${variant}: ${lang} ${theme}`, async ({ page }) => {
        await open(page, lang, theme);
        await addContract(page, lang);
        await expectState(page, 'saved', 15_000);
        const before = (await files(page))[PLACE];
        const moved: Row[] = [['sch_o', ORDERS, file], rows(ORDERS)[1]!];

        await putOnDisk(page, `${DIR}/${file}`, sheet('sch_o', ORDERS));
        const there = (await files(page))[PLACE];

        await putOnDisk(page, MANIFEST, manifest(moved));
        await page.getByRole('textbox', { name: TEXTS[lang].path, exact: true }).fill('/changed');
        const wanted = say(variant, lang, {
          path: PLACE,
          owner: ORDERS,
          file: file.replace('schemas/', ''),
        });
        const alert = page.getByRole('alert').filter({ hasText: TEXTS[lang].failed });

        await expect(alert).toContainText(wanted, { timeout: 15_000 });
        await shot(page, `${variant.split('.')[1]}-${lang}-${theme}`);
        const now = await files(page);

        expect(now[PLACE]).toBe(there);
        expect(Object.keys(now).filter((key) => key.endsWith('.bak.json'))).toEqual([]);
        expect(before).toBeDefined();
      });
    }

    test(`S-6 errors.contractsPathConflictNoOwner: ${lang} ${theme}`, async ({ page }) => {
      await open(page, lang, theme, ORDERS, { [PLACE]: '{oops' });
      await expect(panelText(page)).toBeVisible();
      await putOnDisk(page, at('b2.json'), sheet('sch_b', 'Billing'));
      await putOnDisk(
        page,
        MANIFEST,
        manifest([rows(ORDERS)[0]!, ['sch_b', 'Billing', 'schemas/b2.json']]),
      );
      await startOver(page, lang, `noowner-${lang}-${theme}`);
      const wanted = say('errors.contractsPathConflictNoOwner', lang, {
        path: at('b2.contracts.json'),
      });

      await expect(view(page)).toContainText(wanted, { timeout: 15_000 });
      await shot(page, `contractsPathConflictNoOwner-${lang}-${theme}`);
      const now = await files(page);

      expect(now[PLACE]).toBe('{oops');
      expect(Object.keys(now).filter((key) => key.endsWith('.bak.json'))).toEqual([]);
    });
  }
}
