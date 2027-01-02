/// <reference lib="dom" />
// The project "Shop" with one diagram on the disk of the fake window: shared by the specs of a contracts file that
// another program writes.
import { expect, type Page } from '@playwright/test';
import { APP_URL, diskFiles, fakeTauri, serveBuilt } from '@tests/e2e/platform/support';
import { byTestId } from '@tests/e2e/save/support';
import type { FileTexts } from '@/storage/testing/file-texts';

const DIR = '/home/user/Documents/singularity-system-design/a-rather-long-folder-name-of-the-shop';
const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';
const SHEET_PLACE = `${DIR}/schemas/billing.json`;
const SHOTS = process.env['SHOTS'];

export const PLACE = `${DIR}/schemas/billing.contracts.json`;
export const LANGUAGES = ['ru', 'en', 'uk'] as const;
export const THEMES = ['light', 'dark'] as const;

export type Language = (typeof LANGUAGES)[number];

const MANIFEST = JSON.stringify({
  formatVersion: 1,
  id: 'prj_shop',
  name: 'Shop',
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-02T00:00:00.000Z',
  schemas: [{ id: 'sch_b', name: 'Billing', file: 'schemas/billing.json' }],
});

const SHEET = JSON.stringify({
  formatVersion: 1,
  id: 'sch_b',
  kind: 'architecture',
  name: 'Billing',
  nodes: [
    { id: 'n_1', type: 'client', name: 'Web' },
    { id: 'n_2', type: 'service', name: 'Ledger' },
  ],
  edges: [
    { id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_2' }, contractCount: 1 },
  ],
  layout: {
    nodes: { n_1: { x: 120, y: 120 }, n_2: { x: 480, y: 120 } },
    edges: { e_1: { waypoints: [] } },
  },
});

export function contracts(path: string): string {
  return JSON.stringify({
    formatVersion: 1,
    schemaId: 'sch_b',
    edges: { e_1: [{ id: 'a', form: 'http', method: 'GET', path }] },
  });
}

type Fake = Window & { __FAKE_TAURI__: { put(path: string, text: string): void } };

export interface Look {
  language: Language;
  theme: (typeof THEMES)[number];
  width: number;
  height?: number;
}

/** The diagram is open over the contracts file `text`, and its contracts are not read yet. */
export async function openDiagram(
  page: Page,
  { built, look, text }: { built: string; look: Look; text: string },
): Promise<void> {
  const { language, theme, width, height = 800 } = look;
  const files: FileTexts = {
    [`${DIR}/project.json`]: MANIFEST,
    [SHEET_PLACE]: SHEET,
    [PLACE]: text,
    [SETTINGS_FILE]: JSON.stringify({ formatVersion: 1, language, theme, autosave: true }),
  };

  await serveBuilt(page, built);
  await fakeTauri(page);

  await page.addInitScript((all) => {
    for (const [path, content] of Object.entries(all)) {
      (window as unknown as Fake).__FAKE_TAURI__.put(path, content);
    }
  }, files);

  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width, height });
  await page.goto(APP_URL);
  await byTestId(page, 'project-row').filter({ hasText: 'Shop' }).click();
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Ledger' })).toBeVisible();
}

/** Node the edge starts from, as the diagram on the disk has it. */
export async function sourceOnDisk(page: Page): Promise<string> {
  const sheet = JSON.parse((await diskFiles(page))[SHEET_PLACE] ?? '{}') as {
    edges?: { from: { node: string } }[];
  };

  return sheet.edges?.[0]?.from.node ?? 'no edge';
}

export async function copiesOf(page: Page): Promise<[string, string][]> {
  return Object.entries(await diskFiles(page)).filter(([path]) => path.endsWith('.bak.json'));
}

export async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  }
}
