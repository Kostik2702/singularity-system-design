/// <reference lib="dom" />
// SSD-943, S-1, S-2 и S-4 глазами человека: окно ухода и окно закрытия называют то, что не записалось, и файл именно
// этого отказа; полоса рядом говорит о том же. Собранное приложение с поддельным Tauri (../platform/support.ts): только
// в нём окно закрывают. Все строки сценариев - tests/editor/stale-project/refused-words.test.tsx. Тексты набраны руками
// из тикета (G-1) и docs/contracts/ux.md.
import { expect, test, type Page } from '@playwright/test';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import {
  APP_URL,
  buildPage,
  diskFiles,
  expectFakeComplete,
  fakeTauri,
  putOnDisk,
  requestClose,
  serveBuilt,
} from '@tests/e2e/platform/support';
import { alerts, expectState, saveButton, schemaItem, byTestId } from './support';

const ROOT = '/home/user/Documents/singularity-system-design';
const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';
const TEXTS = {
  ru: {
    contracts: 'Не удалось сохранить контракты схемы. Правки остались несохранёнными.',
    schema: 'Не удалось сохранить схему. Правки остались несохранёнными.',
    barContracts: 'Не удалось сохранить контракты схемы.',
    barSchema: 'Не удалось сохранить схему.',
    reason: 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: ',
    buttons: ['Отмена', 'Не сохранять', 'Сохранить'],
    edit: 'Изменить',
    toList: 'К списку',
    toSchema: 'К схеме',
  },
  en: {
    contracts: "Could not save the diagram's contracts. The changes are still unsaved.",
    schema: 'Could not save the diagram. The changes are still unsaved.',
    barContracts: "Could not save the diagram's contracts.",
    barSchema: 'Could not save the diagram.',
    reason: 'Check that the folder is writable and try again. File: ',
    buttons: ['Cancel', "Don't save", 'Save'],
    edit: 'Edit',
    toList: 'Back to list',
    toSchema: 'Back to schema',
  },
};

type Language = keyof typeof TEXTS;
const LANGUAGES = ['ru', 'en'] as const;
const WAYS = ['уходит к проектам', 'закрывает окно'] as const;

type Way = (typeof WAYS)[number];
const ID: Record<Way, string> = { 'уходит к проектам': 'leave', 'закрывает окно': 'close-guard' };

type Fake = Window & {
  __FAKE_TAURI__: { destroyed: number; put(path: string, text: string): void };
  __TAURI_INTERNALS__: {
    invoke(command: string, args?: unknown, init?: unknown): Promise<unknown>;
  };
  __REFUSED__?: string[];
};

let built = '';

test.use({ colorScheme: 'light' });
test.beforeAll(async () => {
  test.setTimeout(180_000);
  built = await buildPage();
});

interface Paths {
  manifest: string;
  schemaPath: string;
  contractsPath: string;
}
interface Start {
  language: Language;
  autosave: boolean;
  folder?: string;
  file?: string;
  size?: { width: number; height: number };
}

/** Проект из одной схемы: связь `e_1` с одним контрактом, открыт её лист. */
async function start(page: Page, options: Start): Promise<Paths> {
  const { language, autosave, folder = 'chat', file = 'x' } = options;
  const dir = `${ROOT}/${folder}`;
  const paths = {
    manifest: `${dir}/project.json`,
    schemaPath: `${dir}/schemas/${file}.json`,
    contractsPath: `${dir}/schemas/${file}.contracts.json`,
  };
  const time = '2026-06-01T00:00:00.000Z';
  const files = {
    [SETTINGS_FILE]: JSON.stringify({ formatVersion: 1, language, autosave }),
    [paths.manifest]: JSON.stringify({
      formatVersion: 1,
      id: 'prj_1',
      name: 'Chat',
      createdAt: time,
      updatedAt: time,
      schemas: [{ id: 'sch_x', name: 'Xray', file: `schemas/${file}.json` }],
    }),
    [paths.schemaPath]: JSON.stringify({
      formatVersion: 1,
      id: 'sch_x',
      kind: 'architecture',
      name: 'Xray',
      nodes: [
        { id: 'n_1', type: 'client', name: 'Web App' },
        { id: 'n_2', type: 'service', name: 'Billing' },
      ],
      edges: [
        {
          id: 'e_1',
          type: 'http',
          from: { node: 'n_1' },
          to: { node: 'n_2' },
          contractCount: 1,
        },
      ],
      layout: {
        nodes: { n_1: { x: 120, y: 120 }, n_2: { x: 480, y: 120 } },
        edges: { e_1: { waypoints: [] } },
      },
    }),
    // сторона в контракте: разворот связи меняет оба файла
    [paths.contractsPath]: JSON.stringify({
      formatVersion: 1,
      schemaId: 'sch_x',
      edges: {
        e_1: [
          { id: 'c_1', form: 'http', method: 'GET', path: '/mine', responsibility: { from: 'A' } },
        ],
      },
    }),
  };

  await serveBuilt(page, built);
  await fakeTauri(page);
  await page.addInitScript((all) => {
    const testWindow = window as unknown as Fake;

    for (const [path, text] of Object.entries(all)) {
      testWindow.__FAKE_TAURI__.put(path, text);
    }

    const inner = testWindow.__TAURI_INTERNALS__.invoke;

    testWindow.__TAURI_INTERNALS__.invoke = (command, args, init) => {
      const path = (init as { headers?: Record<string, string> } | undefined)?.headers?.['path'];

      if (
        command === 'write_file_atomic' &&
        testWindow.__REFUSED__?.includes(decodeURIComponent(path!))
      ) {
        return Promise.reject(new Error('Permission denied (os error 13)'));
      }

      return inner(command, args, init);
    };
  }, files);
  await page.setViewportSize(options.size ?? { width: 1440, height: 900 });
  await page.goto(APP_URL);
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(schemaItem(page, 'Xray')).toHaveAttribute('data-active', 'true');
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Web App' })).toBeVisible();
  await expectState(page, 'saved');

  return paths;
}

/** С этого мига не пишутся ровно эти файлы. */
function refuse(page: Page, ...files: string[]) {
  return page.evaluate((all) => {
    (window as unknown as Fake).__REFUSED__ = all;
  }, files);
}

/** Путь контракта правят в «Контрактах», человек возвращается к листу. */
async function editContract(page: Page, language: Language): Promise<void> {
  await clickEdge(page, 'e_1');
  await enterContracts(page);
  const view = byTestId(page, 'contracts-view');

  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await view.getByRole('button', { name: TEXTS[language].edit, exact: true }).click();
  const field = view.locator('input[value="/mine"]').first();

  await field.fill('/changed');
  await page.keyboard.press('Tab');
  await view.getByRole('button', { name: TEXTS[language].toList, exact: true }).click();
  await view.getByRole('button', { name: TEXTS[language].toSchema, exact: true }).first().click();
  await expect(byTestId(page, 'save-status')).toHaveCount(1);
}

async function nudge(page: Page): Promise<void> {
  await byTestId(page, 'canvas-node').filter({ hasText: 'Billing' }).click();
  await page.keyboard.press('ArrowRight');
}

async function go(page: Page, way: Way) {
  if (way === 'закрывает окно') {
    await requestClose(page);
  } else {
    await byTestId(page, 'btn-back').click();
  }

  await expect(byTestId(page, `${ID[way]}-save`)).toBeVisible();

  return page.getByRole('dialog');
}

/** Окно и полоса под ним: слова, причина и путь целиком. */
async function bothTell(
  page: Page,
  language: Language,
  part: 'contracts' | 'schema',
  path: string,
) {
  const strings = TEXTS[language];
  const alert = page.getByRole('dialog').getByRole('alert');

  await expect(alert).toHaveText(`${strings[part]} ${strings.reason}${path}`);
  // под окном полоса скрыта от чтения с экрана, но видна
  const bar = page.getByRole('alert', { includeHidden: true }).filter({
    hasText: `${part === 'contracts' ? strings.barContracts : strings.barSchema} ${strings.reason}`,
  });

  await expect(bar).toHaveCount(1);
  await expect(bar).toContainText(path);
  await expect(page.getByRole('alert', { includeHidden: true })).toHaveCount(2);
}

function destroyed(page: Page) {
  return page.evaluate(() => (window as unknown as Fake).__FAKE_TAURI__.destroyed);
}

for (const language of LANGUAGES) {
  for (const way of WAYS) {
    test(`S-1, S-2 ${language}: человек ${way}: отказали контракты, потом оба файла`, async ({
      page,
    }) => {
      const { schemaPath, contractsPath } = await start(page, { language, autosave: true });

      await refuse(page, contractsPath);
      await editContract(page, language);
      await expectState(page, 'error', 10_000);
      const dialog = await go(page, way);

      await bothTell(page, language, 'contracts', contractsPath);
      await expect(dialog.getByRole('button')).toHaveText(TEXTS[language].buttons);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      await refuse(page, schemaPath, contractsPath);
      await nudge(page);
      await expect(alerts(page)).toContainText(
        `${TEXTS[language].barSchema} ${TEXTS[language].reason}${schemaPath}`,
        {
          timeout: 10_000,
        },
      );
      await go(page, way);
      await bothTell(page, language, 'schema', schemaPath);
      await expect(dialog.getByRole('button')).toHaveText(TEXTS[language].buttons);
      await byTestId(page, `${ID[way]}-cancel`).click();
      expect(await destroyed(page)).toBe(0);

      // папку починили: «Сохранить» убирает полосу, правки на диске
      await refuse(page);
      await saveButton(page).click();
      await expectState(page, 'saved');
      await expect(alerts(page)).toHaveCount(0);
      expect((await diskFiles(page))[contractsPath]).toContain('/changed');
      await expectFakeComplete(page);
    });

    test(`S-4 ${language}: ${way}, Ctrl+S под открытым окном: оба файла, потом одни контракты`, async ({
      page,
    }) => {
      const { schemaPath, contractsPath } = await start(page, { language, autosave: false });

      await editContract(page, language);
      await nudge(page);
      const dialog = await go(page, way);

      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await refuse(page, schemaPath, contractsPath);
      await page.keyboard.press('ControlOrMeta+s');
      await bothTell(page, language, 'schema', schemaPath);
      await refuse(page, contractsPath);
      await page.keyboard.press('ControlOrMeta+s');
      await bothTell(page, language, 'contracts', contractsPath);
      await refuse(page);
      await byTestId(page, `${ID[way]}-save`).click();

      if (way === 'закрывает окно') {
        await expect.poll(() => destroyed(page)).toBe(1);
      } else {
        await expect(byTestId(page, 'project-row')).toHaveCount(1);
      }

      expect((await diskFiles(page))[contractsPath]).toContain('/changed');
      await expectFakeComplete(page);
    });
  }
}

// имена папки и файла в 200 знаков без пробела: перенести их по словам нельзя
const LONG = { folder: 'p'.repeat(200), file: 's'.repeat(200) };

for (const way of WAYS) {
  for (const what of ['разворот записан наполовину', 'в папке другой проект'] as const) {
    test(`окно 960 на 600, самый длинный путь, ${what}: ${way}`, async ({ page }) => {
      const { schemaPath, manifest } = await start(page, {
        language: 'ru',
        autosave: false,
        ...LONG,
        size: { width: 960, height: 600 },
      });
      const half = what === 'разворот записан наполовину';

      if (half) {
        await clickEdge(page, 'e_1');
        await byTestId(page, 'inspector-reverse').click();
        await expectState(page, 'dirty');
        await refuse(page, schemaPath);
      } else {
        await nudge(page);
        const raw = JSON.parse((await diskFiles(page))[manifest]!) as object;

        await putOnDisk(page, manifest, JSON.stringify({ ...raw, id: 'prj_other' }));
      }

      const dialog = await go(page, way);

      if (half) {
        await byTestId(page, `${ID[way]}-save`).click();
      } else {
        await page.keyboard.press('ControlOrMeta+s');
      }

      const alert = dialog.getByRole('alert');

      await expect(alert).toContainText(half ? schemaPath : manifest);
      await expect(dialog.getByRole('button')).toHaveText(
        half ? ['Отмена', 'Сохранить'] : TEXTS.ru.buttons,
      );
      const box = (await dialog.boundingBox())!;

      for (const button of await dialog.getByRole('button').all()) {
        await expect(button).toBeInViewport({ ratio: 1 });
        await button.click({ trial: true });
        const at = (await button.boundingBox())!;

        expect(at.x).toBeGreaterThanOrEqual(box.x);
        expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
        expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height);
      }

      // путь не уходит вбок
      expect(
        await alert.evaluate((element) => element.scrollWidth - element.clientWidth),
      ).toBeLessThanOrEqual(0);
    });
  }
}
