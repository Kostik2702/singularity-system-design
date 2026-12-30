/// <reference lib="dom" />
// SSD-799, SSD-904: the open project `chat` and the other project that takes its folder, on the built application with
// a fake Tauri (../platform/support.ts). Shared by ./foreign-project.spec.ts and ../export/foreign-folder.spec.ts.
import { expect, type Page } from '@playwright/test';
import { APP_URL, buildPage, diskFiles, fakeTauri, serveBuilt } from '@tests/e2e/platform/support';
import { expectState, schemaItem, byTestId } from './support';

export const ROOT = '/home/user/Documents/singularity-system-design';
export const DIR = `${ROOT}/chat`;
export const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';
export const MANIFEST = `${DIR}/project.json`;
export type Language = 'ru' | 'en' | 'uk';
export type Files = Record<string, string>;

export function project(id: string, schemas: [string, string, string][]) {
  return JSON.stringify({
    formatVersion: 1,
    id,
    name: 'Chat',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    schemas: schemas.map(([sid, name, file]) => ({ id: sid, name, file })),
  });
}

export function sheet(id: string, name: string, node: string, contractCount = 0) {
  return JSON.stringify({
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
}

export function contracts(schemaId: string, path: string) {
  return JSON.stringify({
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path }] },
  });
}

export const OLD: Files = {
  [MANIFEST]: project('prj_old', [
    ['sch_x', 'Xray', 'schemas/x.json'],
    ['sch_z', 'Zulu', 'schemas/z.json'],
  ]),
  [`${DIR}/schemas/x.json`]: sheet('sch_x', 'Xray', 'Web App', 1),
  [`${DIR}/schemas/x.contracts.json`]: contracts('sch_x', '/mine'),
  [`${DIR}/schemas/z.json`]: sheet('sch_z', 'Zulu', 'Zed'),
};
export const NEW: Files = {
  [MANIFEST]: project('prj_new', [['sch_y', 'Yoke', 'schemas/x.json']]),
  [`${DIR}/schemas/x.json`]: sheet('sch_y', 'Yoke', 'Yard', 1),
  [`${DIR}/schemas/x.contracts.json`]: contracts('sch_y', '/theirs'),
};

export type Fake = Window & {
  __FAKE_TAURI__: { destroyed: number; put(path: string, text: string): void };
  __TAURI_INTERNALS__: { invoke(command: string, args: unknown): Promise<unknown> };
};
let built = '';

/** Call in `beforeAll` of the spec, before `openOld`. */
export async function buildOnce(): Promise<void> {
  built = await buildPage();
}

export async function folder(page: Page): Promise<Files> {
  return Object.fromEntries(
    Object.entries(await diskFiles(page)).filter(([key]) => key.startsWith(DIR)),
  );
}

/** The folder goes away whole and one with these files takes its place; gives what lay there. */
export async function swap(page: Page, files: Files): Promise<Files> {
  const was = await folder(page);

  await page.evaluate(
    async ([dir, all]) => {
      const testWindow = window as unknown as Fake;

      await testWindow.__TAURI_INTERNALS__.invoke('remove_entry', { path: dir });

      for (const [path, text] of Object.entries(all)) {
        testWindow.__FAKE_TAURI__.put(path, text);
      }
    },
    [DIR, files] as const,
  );
  expect(await folder(page)).toEqual(files);

  return was;
}

interface OpenOldOptions {
  language: Language;
  isAutosaveOn?: boolean;
  settings?: Record<string, unknown>;
}

/** The window with X of the old project open. */
export async function openOld(
  page: Page,
  { language, isAutosaveOn = true, settings = {} }: OpenOldOptions,
): Promise<void> {
  await serveBuilt(page, built);
  await fakeTauri(page);
  const start: Files = {
    ...OLD,
    [SETTINGS_FILE]: JSON.stringify({
      formatVersion: 1,
      language,
      autosave: isAutosaveOn,
      ...settings,
    }),
  };

  await page.addInitScript((files) => {
    const testWindow = window as unknown as Fake;

    for (const [path, text] of Object.entries(files)) {
      testWindow.__FAKE_TAURI__.put(path, text);
    }
  }, start);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(APP_URL);
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await schemaItem(page, 'Xray').click();
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Web App' })).toBeVisible();
  await expectState(page, 'saved');
}
