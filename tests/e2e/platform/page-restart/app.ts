// The built app for the files of this folder, and its opening on the fake disk.
import type { Page } from '@playwright/test';
import { openEmptySheet } from '@tests/e2e/editor/support';
import { APP_URL, app, serveBuilt } from '@tests/e2e/platform/support';
import { fakeWithDisk } from './disk';

export async function openApp(page: Page, settings?: Record<string, unknown>): Promise<void> {
  await serveBuilt(page, app.built);
  await fakeWithDisk(page, settings);
  await openEmptySheet(page, { project: 'Chat', url: APP_URL });
}
