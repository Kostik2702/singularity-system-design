// The built app for the files of this folder, opened on the folder of a project with the bars asked for.
import { expect, test, type Page } from '@playwright/test';
import { APP_URL, buildPage, fakeTauri, serveBuilt } from '@tests/e2e/platform/support';
import type { SchemaListEntry } from '@tests/e2e/shared/types';
import { byTestId } from '@tests/e2e/projects/support';
import { bars } from './area';
import { ROOMY, SETTINGS, dirOf, folderOf, manifestOf, type World } from './world';

const app = { built: '' };

export function buildAppFirst(): void {
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    app.built = await buildPage();
  });
}

export async function open(page: Page, world: World): Promise<SchemaListEntry[]> {
  const { files, schemas } = folderOf(world);

  await serveBuilt(page, app.built);
  await fakeTauri(page);

  await page.addInitScript(
    (all) => {
      const fake = (
        window as unknown as {
          __FAKE_TAURI__: { put(path: string, text: string): void };
        }
      ).__FAKE_TAURI__;

      for (const [path, text] of Object.entries(all)) {
        fake.put(path, text);
      }
    },
    {
      ...files,
      [`${dirOf(world)}/project.json`]: manifestOf(schemas),
      [SETTINGS]: JSON.stringify({
        formatVersion: 1,
        language: world.language ?? 'en',
        theme: 'light',
        autosave: false,
      }),
    },
  );

  await page.setViewportSize(ROOMY);
  await page.goto(APP_URL);
  await byTestId(page, 'project-row').click();

  if (world.isUnreadable) {
    await expect(page.getByRole('alert')).toHaveCount(1);
  } else {
    await expect(byTestId(page, 'canvas-node')).toHaveCount(2);
  }

  await expect(bars(page, world.language)).toHaveCount(world.bars + (world.beyond === 0 ? 1 : 0));

  return schemas;
}
