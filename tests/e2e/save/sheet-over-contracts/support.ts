/// <reference lib="dom" />
// The built application with a fake Tauri, the diagram Xray open, and a contracts file laid in place of its sheet past
// the application. Texts are typed by hand from the requirement.
import { expect, type Page } from '@playwright/test';
import type { Language } from '@/common/types/i18n/languages';
import type { FileTexts } from '@/storage/testing/file-texts';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import {
  APP_URL,
  app,
  diskFiles,
  fakeTauri,
  putOnDisk,
  serveBuilt,
} from '@tests/e2e/platform/support';
import { ROOT, SETTINGS_FILE, contracts, project, sheet } from '@tests/e2e/save/foreign-support';
import type { Fake } from '@tests/e2e/save/foreign-support';
import { byTestId, expectState, schemaItem } from '@tests/e2e/save/support';
import { say } from '@tests/storage/foreign-file/texts';

/** With a side in the contract: to turn the edge round changes both files. */
export const OWN_CONTRACTS = contracts('sch_x', '/mine').replace(
  '"path":"/mine"',
  '"path":"/mine","responsibility":{"from":"A"}',
);
export const OTHER_CONTRACTS = contracts('sch_z', '/theirs');

export const TEXTS = {
  ru: {
    barSheet: 'Не удалось сохранить схему.',
    barContracts: 'Не удалось сохранить контракты схемы.',
    asked: 'Не удалось сохранить схему. Правки остались несохранёнными.',
    status: 'Ошибка сохранения',
    buttons: ['Отмена', 'Не сохранять', 'Сохранить'],
    edit: 'Изменить',
    startOver: 'Начать заново',
  },
  en: {
    barSheet: 'Could not save the diagram.',
    barContracts: "Could not save the diagram's contracts.",
    asked: 'Could not save the diagram. The changes are still unsaved.',
    status: 'Save failed',
    buttons: ['Cancel', "Don't save", 'Save'],
    edit: 'Edit',
    startOver: 'Start over',
  },
  uk: {
    barSheet: 'Не вдалося зберегти схему.',
    barContracts: 'Не вдалося зберегти контракти схеми.',
    asked: 'Не вдалося зберегти схему. Зміни залишилися незбереженими.',
    status: 'Помилка збереження',
    buttons: ['Скасувати', 'Не зберігати', 'Зберегти'],
    edit: 'Змінити',
    startOver: 'Почати заново',
  },
};

export interface Place {
  dir: string;
  sheetPath: string;
  contractsPath: string;
}

export interface Start {
  language: Language;
  theme?: 'light' | 'dark';
  autosave?: boolean;
  folder?: string;
  file?: string;
}

export function reason(language: Language, { sheetPath }: Place): string {
  return say('schemaFileNotThis', language, { path: sheetPath });
}

export async function start(page: Page, options: Start): Promise<Place> {
  const { language, theme = 'light', autosave = true, folder = 'chat', file = 'x' } = options;
  const dir = `${ROOT}/${folder}`;
  const place = {
    dir,
    sheetPath: `${dir}/schemas/${file}.json`,
    contractsPath: `${dir}/schemas/${file}.contracts.json`,
  };
  const files: FileTexts = {
    [SETTINGS_FILE]: JSON.stringify({ formatVersion: 1, language, theme, autosave }),
    [`${dir}/project.json`]: project('prj_1', [
      ['sch_x', 'Xray', `schemas/${file}.json`],
      ['sch_z', 'Zulu', 'schemas/z.json'],
    ]),
    [place.sheetPath]: sheet('sch_x', 'Xray', { node: 'Web App', contractCount: 1 }),
    [place.contractsPath]: OWN_CONTRACTS,
    [`${dir}/schemas/z.json`]: sheet('sch_z', 'Zulu', { node: 'Zed' }),
  };

  await serveBuilt(page, app.built);
  await fakeTauri(page);

  await page.addInitScript((all) => {
    for (const [path, text] of Object.entries(all)) {
      (window as unknown as Fake).__FAKE_TAURI__.put(path, text);
    }
  }, files);

  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(APP_URL);
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await schemaItem(page, 'Xray').click();
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Web App' })).toBeVisible();
  await expectState(page, 'saved');

  return place;
}

/** Past the application; gives every file of the project as it lies then. */
export async function lay(page: Page, place: Place, files: FileTexts): Promise<FileTexts> {
  for (const [path, text] of Object.entries(files)) {
    await putOnDisk(page, path, text);
  }

  return projectFiles(page, place);
}

export async function projectFiles(page: Page, { dir }: Place): Promise<FileTexts> {
  return Object.fromEntries(
    Object.entries(await diskFiles(page)).filter(([path]) => path.startsWith(`${dir}/`)),
  );
}

export async function takeAway(page: Page, path: string): Promise<void> {
  await page.evaluate(
    (gone) =>
      (window as unknown as Fake).__TAURI_INTERNALS__.invoke('remove_entry', { path: gone }),
    path,
  );
}

function billing(page: Page) {
  return byTestId(page, 'canvas-node').filter({ hasText: 'Billing' });
}

/** The node moves by the arrow key; gives where it is on the screen. */
export async function nudge(page: Page): Promise<number> {
  await billing(page).click();
  await page.keyboard.press('Shift+ArrowRight');

  return billingX(page);
}

export async function billingX(page: Page): Promise<number> {
  const box = await billing(page).boundingBox();

  return Math.round(box?.x ?? -1);
}

/** Where the file at `path` puts the node. */
export async function storedX(page: Page, path: string): Promise<number> {
  const files = await diskFiles(page);
  const stored = JSON.parse(files[path] ?? 'null') as {
    layout?: { nodes: Record<string, { x: number }> };
  } | null;

  return stored?.layout?.nodes.n_2?.x ?? -1;
}

/** The first contract of the edge gets another path; the view of the contracts stays open. */
export async function editContract(page: Page, language: Language): Promise<void> {
  await clickEdge(page, 'e_1');
  await enterContracts(page);
  const view = byTestId(page, 'contracts-view');

  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await view.getByRole('button', { name: TEXTS[language].edit, exact: true }).click();
  await view.locator('input[value="/mine"]').first().fill('/changed');
  await page.keyboard.press('Tab');
}

const SHOTS = process.env['SHOTS'];

/** With SHOTS=<dir> the screen is saved for the eyes at both widths. */
export async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) {
    return;
  }

  for (const width of [960, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.screenshot({
      path: `${SHOTS}/${name}-${String(width)}.png`,
      animations: 'disabled',
    });
  }
}
