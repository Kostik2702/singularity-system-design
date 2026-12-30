// The built app for the files of this folder, and its opening on the fake disk.
import { test, type Page } from '@playwright/test';
import { openEmptySheet } from '@tests/e2e/editor/support';
import { APP_URL, buildPage, serveBuilt } from '@tests/e2e/platform/support';
import { fakeWithDisk } from './disk';

/** Filled before the first test of the calling file. */
export const app = { built: '' };

export function buildAppFirst(): void {
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    app.built = await buildPage();
  });
}

export async function openApp(page: Page, settings?: Record<string, unknown>): Promise<void> {
  await serveBuilt(page, app.built);
  await fakeWithDisk(page, settings);
  await openEmptySheet(page, { project: 'Chat', url: APP_URL });
}
