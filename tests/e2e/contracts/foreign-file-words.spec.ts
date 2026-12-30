/// <reference lib="dom" />
// The texts are typed from the requirement, not read from the app. With SHOTS=<dir> the screens are saved for the eyes.
import { expect, test, type Page } from '@playwright/test';
import {
  APP_URL,
  buildPage,
  diskFiles,
  fakeTauri,
  putOnDisk,
  serveBuilt,
} from '@tests/e2e/platform/support';
import { expectState, schemaItem, byTestId } from '@tests/e2e/save/support';
import { LANGUAGES, say, type Language } from '@tests/editor/session-contracts/foreign-file-texts';
import type { FileTexts } from '@/storage/testing/file-texts';
import type { SchemaTableRow } from '@tests/e2e/shared/types';
import { contractsBlockText } from '@tests/e2e/shared/locators';
import { enterContracts, selectEdge } from './support/world';
import { contractsView } from './support/rows';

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
} satisfies Record<Language, object>;

function rows(orders: string): SchemaTableRow[] {
  return [
    ['sch_o', orders, 'schemas/orders.json'],
    ['sch_b', 'Billing', 'schemas/billing.json'],
  ];
}

function manifest(list: SchemaTableRow[]) {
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

async function files(page: Page): Promise<FileTexts> {
  return Object.fromEntries(
    Object.entries(await diskFiles(page)).filter(([key]) => key.startsWith(DIR)),
  );
}

async function copy(page: Page) {
  const found = Object.keys(await files(page)).filter((key) => key.endsWith('.bak.json'));

  expect(found).toHaveLength(1);

  return found[0]!;
}

interface Opened {
  language: Language;
  theme: 'light' | 'dark';
  orders?: string;
  extra?: FileTexts;
}

async function open(
  page: Page,
  { language, theme, orders = ORDERS, extra = {} }: Opened,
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
        language,
        theme,
        autosave: true,
      }),
      ...extra,
    },
  );

  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(APP_URL);
  await byTestId(page, 'project-row').filter({ hasText: 'Shop' }).click();
  await schemaItem(page, 'Billing').click();
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Web sch_b' })).toBeVisible();
  await selectEdge(page, 'Web sch_b', 'Ledger');
  await enterContracts(page);
}

async function addContract(page: Page, language: Language): Promise<void> {
  await contractsView(page)
    .getByRole('button', { name: TEXTS[language].add, exact: true })
    .first()
    .click();
  await page.getByRole('textbox', { name: TEXTS[language].path, exact: true }).fill('/new');
}

async function shot(page: Page, name: string) {
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  }
}

/** The button of the panel and then the one of its question */
async function startOver(page: Page, language: Language, name: string): Promise<void> {
  await contractsView(page).getByRole('button', { name: TEXTS[language].drop }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));

  await shot(page, `${name}-question`);
  await dialog.getByRole('button', { name: TEXTS[language].drop }).click();
}

for (const language of LANGUAGES) {
  for (const theme of ['light', 'dark'] as const) {
    test(`S-1 the strip after a write names the owner: ${language} ${theme}`, async ({ page }) => {
      await open(page, { language, theme, orders: LONG });
      await putOnDisk(page, PLACE, contracts('sch_o'));
      await addContract(page, language);
      await expectState(page, 'saved', 15_000);
      const path = await copy(page);
      const text = say('editor.screen.alerts.contractsAsideOwner', language, {
        owner: LONG,
        path,
        file: 'orders.contracts.json',
      });
      const strip = page.getByRole('status').filter({ hasText: path });

      await expect(strip).toHaveCount(1);
      expect(await strip.textContent()).toContain(text);
      await shot(page, `bar-owner-${language}-${theme}`);
    });

    test(`S-4, S-5 the panel of a foreign file and "Start over": ${language} ${theme}`, async ({
      page,
    }) => {
      await open(page, { language, theme, orders: LONG, extra: { [PLACE]: contracts('sch_o') } });
      await expect(contractsBlockText(page)).toBeVisible();
      expect(await contractsBlockText(page).locator('p').first().textContent()).toBe(
        say('contracts:blocked.foreign.text', language, { path: PLACE, owner: LONG.trim() }),
      );
      await shot(page, `panel-owner-${language}-${theme}`);
      await startOver(page, language, `panel-owner-${language}-${theme}`);
      await expect(contractsBlockText(page)).toHaveCount(0);
      const path = await copy(page);
      const strip = page.getByRole('status').filter({ hasText: path });

      await expect(strip).toHaveCount(1);
      expect(await strip.textContent()).toContain(
        say('editor.screen.alerts.contractsStartedOverOwner', language, {
          owner: LONG,
          path,
          file: 'orders.contracts.json',
        }),
      );
      await shot(page, `bar-started-${language}-${theme}`);
    });

    test(`S-5 the owner has no name, S-2 a file of nobody: ${language} ${theme}`, async ({
      page,
    }) => {
      await open(page, { language, theme, orders: '  ', extra: { [PLACE]: contracts('sch_o') } });
      await expect(contractsBlockText(page)).toBeVisible();
      expect(await contractsBlockText(page).locator('p').first().textContent()).toBe(
        say('contracts:blocked.foreign.textNoOwner', language, { path: PLACE }),
      );
      await expect(page.locator('body')).not.toContainText('sch_o');
      await shot(page, `panel-noowner-${language}-${theme}`);
    });

    test(`S-2 the strip about a file of nobody: ${language} ${theme}`, async ({ page }) => {
      await open(page, { language, theme });
      await putOnDisk(page, PLACE, 'not json');
      await addContract(page, language);
      await expectState(page, 'saved', 15_000);
      const path = await copy(page);
      const strip = page.getByRole('status').filter({ hasText: path });

      await expect(strip).toHaveCount(1);
      expect(await strip.textContent()).toContain(
        say('editor.screen.alerts.contractsAsideOther', language, { path }),
      );
      await shot(page, `bar-other-${language}-${theme}`);
    });

    for (const [variant, file] of [
      ['errors.contractsPathConflict', 'schemas/billing.contracts.json'],
      ['errors.contractsPathConflictContracts', 'schemas/billing'],
    ] as const) {
      test(`S-6 ${variant}: ${language} ${theme}`, async ({ page }) => {
        await open(page, { language, theme });
        await addContract(page, language);
        await expectState(page, 'saved', 15_000);
        const before = (await files(page))[PLACE];
        const moved: SchemaTableRow[] = [['sch_o', ORDERS, file], rows(ORDERS)[1]!];

        await putOnDisk(page, `${DIR}/${file}`, sheet('sch_o', ORDERS));
        const there = (await files(page))[PLACE];

        await putOnDisk(page, MANIFEST, manifest(moved));
        await page
          .getByRole('textbox', { name: TEXTS[language].path, exact: true })
          .fill('/changed');
        const wanted = say(variant, language, {
          path: PLACE,
          owner: ORDERS,
          file: file.replace('schemas/', ''),
        });
        const alert = page.getByRole('alert').filter({ hasText: TEXTS[language].failed });

        await expect(alert).toContainText(wanted, { timeout: 15_000 });
        await shot(page, `${variant.split('.')[1]}-${language}-${theme}`);
        const now = await files(page);

        expect(now[PLACE]).toBe(there);
        expect(Object.keys(now).filter((key) => key.endsWith('.bak.json'))).toEqual([]);
        expect(before).toBeDefined();
      });
    }

    test(`S-6 errors.contractsPathConflictNoOwner: ${language} ${theme}`, async ({ page }) => {
      await open(page, { language, theme, orders: ORDERS, extra: { [PLACE]: '{oops' } });
      await expect(contractsBlockText(page)).toBeVisible();
      await putOnDisk(page, at('b2.json'), sheet('sch_b', 'Billing'));
      await putOnDisk(
        page,
        MANIFEST,
        manifest([rows(ORDERS)[0]!, ['sch_b', 'Billing', 'schemas/b2.json']]),
      );
      await startOver(page, language, `noowner-${language}-${theme}`);
      const wanted = say('errors.contractsPathConflictNoOwner', language, {
        path: at('b2.contracts.json'),
      });

      await expect(contractsView(page)).toContainText(wanted, { timeout: 15_000 });
      await shot(page, `contractsPathConflictNoOwner-${language}-${theme}`);
      const now = await files(page);

      expect(now[PLACE]).toBe('{oops');
      expect(Object.keys(now).filter((key) => key.endsWith('.bak.json'))).toEqual([]);
    });
  }
}
