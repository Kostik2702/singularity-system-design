/// <reference lib="dom" />
// "Export" asked for while Z is being created, before the code of the dialog has arrived.
import { expect, test, type Page } from '@playwright/test';
import { anyDialog } from '@tests/e2e/shared/locators';
import { byTestId } from '@tests/e2e/save/support';
import {
  openName,
  pause,
  start,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
} from '@tests/e2e/save/gesture-support';
import {
  choose,
  exportWindow,
  focusInDialog,
  hold,
  onDisk,
  release,
  settled,
  shownNames,
  slow,
  waitParked,
  watch,
} from '@tests/e2e/save/held-support';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import { plusOpen, always, exported } from './creation-steps';

test.use({ locale: 'en-US' });
holdDiskWithoutErrors();

const EXPORT_CODE = '**/src/features/export/index.ts*';

interface ExportGate {
  code: 'pass' | 'fail' | 'hold';
  stopped: (() => Promise<void>)[];
}

/** The code of the export window passes, fails or waits, as `code` says at the time of the request. */
async function gateExportCode(page: Page): Promise<ExportGate> {
  const gate: ExportGate = { code: 'pass', stopped: [] };

  await page.route(EXPORT_CODE, (route) => {
    if (gate.code === 'fail') {
      return route.abort();
    }

    if (gate.code === 'pass') {
      return route.fallback();
    }

    gate.stopped.push(() => route.fallback());
  });

  return gate;
}

/** The creation is over by now; the window whose code was held or refused comes only after it. */
async function letCodeCome(page: Page, gate: ExportGate): Promise<void> {
  if (gate.code === 'hold') {
    await pause(page, 2000);
    await expect(exportWindow(page)).toHaveCount(0);
    expect(await openName(page)).toBe(DIAGRAM_ONE);

    for (const go of gate.stopped.splice(0)) {
      await go();
    }

    gate.code = 'pass';
  } else if (gate.code === 'fail') {
    await expect(byTestId(page, 'window-failed')).toBeVisible();
    await pause(page, 400);
    expect(await openName(page)).toBe(DIAGRAM_ONE);
    gate.code = 'pass';
    await byTestId(page, 'window-failed').getByRole('button', { name: 'Try again' }).click();
  }
}

function expectShownOnce(frames: { open: string; window: string }[]) {
  always(frames, DIAGRAM_ONE);
  // Shown once and never gone: no frame without the window after the first one with it
  const from = frames.findIndex((frame) => frame.window === 'export');

  expect(from).toBeGreaterThanOrEqual(0);
  expect(new Set(frames.slice(from).map((frame) => frame.window))).toEqual(new Set(['export']));
}

function expectExported(files: Record<string, string>, scope: string) {
  const texts = Object.entries(files);
  const mine = texts.filter(([, text]) => text.includes('Alpha'));

  expect(mine).toHaveLength(1);

  if (scope === 'Current diagram') {
    expect(texts).toHaveLength(1);
    expect(mine[0]![0].toLowerCase()).toContain('diagram-1');
  } else {
    const all = texts.map(([name, text]) => `${name}\n${text}`).join('\n');

    for (const name of [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]) {
      expect(all).toContain(name);
    }
  }
}

for (const row of [
  { speed: 'no delay', code: 'already loaded', scope: 'Current diagram' },
  { speed: 'slow', code: 'already loaded', scope: 'Current diagram' },
  { speed: 'slow', code: 'already loaded', scope: 'Whole project' },
  { speed: 'no delay', code: 'arrived after creation ended', scope: 'Current diagram' },
  { speed: 'no delay', code: 'arrived after "Try again"', scope: 'Current diagram' },
] as const) {
  test(`"Export", ${row.speed}, dialog code ${row.code}, ${row.scope}`, async ({ page }) => {
    await start(page);
    const gate = await gateExportCode(page);

    if (row.code === 'already loaded') {
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(anyDialog(page)).toHaveCount(0);
    } else {
      gate.code = row.code === 'arrived after "Try again"' ? 'fail' : 'hold';
    }

    await (row.speed === 'slow' ? hold(page) : slow(page, 0));
    await plusOpen(page);
    const seen = await watch(page);

    await byTestId(page, 'btn-export').click();

    if (row.speed === 'slow') {
      await waitParked(page);
      await expect(exportWindow(page)).toBeVisible();
      await release(page);
    }

    await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);

    await letCodeCome(page, gate);

    await expect(exportWindow(page)).toBeVisible();
    await pause(page, 400);
    await expect.poll(() => focusInDialog(page)).toBe(true);
    await expect(anyDialog(page)).toHaveCount(1);
    const files = await exported(page, row.scope);
    const frames = await seen();

    expectShownOnce(frames);
    expectExported(files, row.scope);

    await byTestId(page, 'export-cancel').click();
    await expect(anyDialog(page)).toHaveCount(0);
    await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
    expect([await openName(page), await shownNames(page)]).toEqual([
      DIAGRAM_ONE,
      [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
    ]);
  });
}

test('the export dialog code never arrives: X stays under the failure dialog and after "Close"', async ({
  page,
}) => {
  await start(page);
  await page.route(EXPORT_CODE, (route) => route.abort());
  await hold(page);
  await plusOpen(page);
  await byTestId(page, 'btn-export').click();
  await waitParked(page);
  await release(page);
  const failed = byTestId(page, 'window-failed');

  await expect(failed).toBeVisible();
  const seen = await watch(page);

  await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
  await failed.getByRole('button', { name: 'Try again' }).click();
  await pause(page, 500);
  await expect(failed).toBeVisible();
  always(await seen(), DIAGRAM_ONE);
  expect(await shownNames(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
  await failed.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(anyDialog(page)).toHaveCount(0);
  await pause(page, 500);
  expect(await openName(page)).toBe(DIAGRAM_ONE);
  await choose(page, DIAGRAM_THREE);
  await expect.poll(() => openName(page)).toBe(DIAGRAM_THREE);
});
