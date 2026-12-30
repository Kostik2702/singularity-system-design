/// <reference lib="dom" />
// An old file with nodes and a bend beyond the sheet limit opens as it is, and autosave does not rewrite it.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  expectNode,
  expectUntouched,
  fileOf,
  nodeElement,
  openSheet,
  panTo,
  sheetText,
  type Sheet,
} from './sheet-limit-support';

test.use({ locale: 'en-US' });

const old: Sheet = {
  nodes: [
    { id: 'A', x: 20000, y: 0 },
    { id: 'B', x: -9001, y: 12345 },
    { id: 'C', x: 0, y: 0 },
  ],
  edges: [{ id: 'e1', from: 'A', to: 'C', bends: [{ x: 15001, y: 300 }] }],
};

/** Waits in the page longer than the autosave delay. */
async function longerThanAutosave(page: Page) {
  const from = await page.evaluate(() => performance.now());

  await page.waitForFunction((startedAt) => performance.now() - startedAt > 4000, from, {
    timeout: 15_000,
  });
}

test('positions unchanged, "Saved", the file is byte for byte as before, no question on leaving', async ({
  page,
}) => {
  const dialogs: string[] = [];

  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type());
    void dialog.accept();
  });

  await openSheet(page, old);
  await expect(byTestId(page, 'autosave-switch')).toHaveAttribute('aria-checked', 'true');
  await longerThanAutosave(page);
  await expectNode(page, 'A', { at: { x: 20000, y: 0 } });
  await expectNode(page, 'B', { at: { x: -9001, y: 12345 } });
  await expectUntouched(page);
  expect(await fileOf(page)).toBe(sheetText(old));
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row')).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(dialogs).toEqual([]);
  expect(await fileOf(page)).toBe(sheetText(old));
});

test('control: autosave writes a node move by itself, and the byte comparison sees it', async ({
  page,
}) => {
  await openSheet(page, old);
  await panTo(page, { x: 0, y: 0 }, { x: 300, y: 300 });
  await nodeElement(page, 'C').click();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => fileOf(page), { timeout: 4000 }).not.toBe(sheetText(old));
  const saved = JSON.parse(await fileOf(page)) as {
    layout: { nodes: Record<string, unknown>; edges: Record<string, unknown> };
  };

  expect(saved.layout.nodes).toEqual({
    A: { x: 20000, y: 0 },
    B: { x: -9001, y: 12345 },
    C: { x: 0, y: 12 },
  });
  expect(saved.layout.edges).toEqual({ e1: { waypoints: [{ x: 15001, y: 300 }] } });
});
