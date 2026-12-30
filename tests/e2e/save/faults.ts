import type { Page } from '@playwright/test';
import { fileOf } from './held-support';
import { DIAGRAM_ONE } from './gesture-support';

// The refusal is one-shot, so it is armed again before the next write.
export async function refuseDiagramOneAlways(page: Page) {
  const file = await fileOf(page, DIAGRAM_ONE);

  await page.evaluate((end) => {
    const testWindow = window as unknown as { __REFUSE__: ReturnType<typeof setInterval> };

    const hook = window.__SSD_TEST__;

    if (!hook) {
      throw new Error('no test hook on the page');
    }

    hook.failNextWrite(end);
    testWindow.__REFUSE__ = setInterval(() => hook.failNextWrite(end), 5);
  }, file);

  return () =>
    page.evaluate(() =>
      clearInterval(
        (window as unknown as { __REFUSE__: ReturnType<typeof setInterval> }).__REFUSE__,
      ),
    );
}

// Broken behind the back of the log and the snapshot.
export async function spoilSchemaFile(page: Page, name: string) {
  const file = await fileOf(page, name);

  await page.evaluate((end) => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1') ?? '{"nodes":[]}') as {
      nodes: { path: string }[];
    };
    const file = snap.nodes.find((node) => node.path.endsWith(`/${end}`));
    const hook = window.__SSD_TEST__;

    if (!file || !hook) {
      throw new Error(`no file to spoil: ${end}`);
    }

    return hook.putFile(file.path, '{ broken');
  }, file);
}
