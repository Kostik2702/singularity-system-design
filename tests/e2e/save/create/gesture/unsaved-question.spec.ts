/// <reference lib="dom" />
// Text typed in X and the question about unsaved changes while a gesture is under way.
import { expect, test, type Page } from '@playwright/test';
import { edges, nodes, nameField } from '@tests/e2e/editor/support';
import { clickEdge } from '@tests/e2e/contracts/support/world';
import { diagramNameField } from '@tests/e2e/shared/locators';
import { expectState, nodeByName, setDelay, byTestId } from '@tests/e2e/save/support';
import {
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
  SLOW,
  SPEEDS,
  pause,
  centre,
  openName,
  typesOn,
  disk,
  typesIn,
  start,
  plus,
  shiftAlpha,
  placeOf,
  drop,
  link,
  typeInName,
  selectAlpha,
  ended,
  under,
  watchPress,
  countDialogs,
  refuseX,
  answer,
} from '@tests/e2e/save/gesture-support';

test.use({ locale: 'en-US' });

/** Types into the focused field letter by letter while the name field of the creation is open, then five more. */
async function typeUntilEnded(page: Page): Promise<string> {
  let text = '';
  const type = async (letter: string) => {
    text += letter;
    await page.keyboard.type(letter);
    await pause(page, 100);
  };

  for (let i = 0; i < 80; i++) {
    const openFields = await diagramNameField(page).count();

    if (openFields === 0) {
      break;
    }

    await type('abcdefgh'[i % 8]!);
  }

  expect(text.length, 'creation took longer than three letters').toBeGreaterThan(3);

  for (const letter of 'vwxyz') {
    await type(letter);
  }

  return text;
}

test.describe('text typed in the field on the right stays in the previous schema', () => {
  for (const [name, delay] of [
    ['fast, at once', 0],
    ['fast, after 700 ms', 0],
    ['slowly, a letter at a time until creation ends and 5 more', SLOW],
  ] as const) {
    test(name, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      await setDelay(page, delay);
      await plus(page);
      let text = 'abc';

      await nameField(page).click();
      await page.keyboard.press('End');

      if (name.endsWith('700 ms')) {
        await pause(page, 700);
      }

      if (delay === 0) {
        await page.keyboard.type(text);
      } else {
        text = await typeUntilEnded(page);
      }

      await ended(page, DIAGRAM_ONE);
      await expect(nameField(page)).toHaveValue(`Alpha${text}`);
      await expect(nameField(page)).toBeFocused();
      expect(
        await nameField(page).evaluate((element) => (element as HTMLInputElement).selectionStart),
      ).toBe(5 + text.length);
      await expect
        .poll(async () => (await disk(page)).sheets[DIAGRAM_ONE]!.nodes[0]!.name, {
          timeout: 15_000,
        })
        .toBe(`Alpha${text}`);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`buttons and lists on the right act on the previous schema, ${speed}`, () => {
    const begin = async (page: Page, what: 'node' | 'edge') => {
      await start(page, { hasContract: true });

      if (what === 'node') {
        await selectAlpha(page);
      } else {
        await clickEdge(page, 'e_1');
        await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
      }

      await setDelay(page, delay);
      await plus(page);
    };

    test('"Delete" a node', async ({ page }) => {
      await begin(page, 'node');
      await byTestId(page, 'inspector-delete').click();
      await ended(page, DIAGRAM_ONE);
      await expect.poll(() => typesOn(page)).toEqual(['database']);
      await expect
        .poll(() => typesIn(page, DIAGRAM_ONE), { timeout: 10_000 })
        .toEqual(['database']);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });

    test('"Contracts" of an edge', async ({ page }) => {
      await begin(page, 'edge');
      await byTestId(page, 'contracts-entry').click();
      await expect(byTestId(page, 'contracts-view')).toBeVisible();
      await expect(byTestId(page, 'contract-row')).toHaveCount(1);
      await expect
        .poll(async () => (await disk(page)).names, { timeout: 10_000 })
        .toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
      await pause(page, 600);
      await expect(byTestId(page, 'contract-row')).toHaveCount(1);
      await setDelay(page, 0);
      await page.getByRole('button', { name: 'Back to diagram' }).click();
      await ended(page, DIAGRAM_ONE);
      await expect(nodes(page)).toHaveCount(2);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });

    test('the type list, picked after 900 ms', async ({ page }) => {
      await begin(page, 'node');
      await byTestId(page, 'inspector-type').click();
      await pause(page, 900);
      await page.getByRole('option', { name: 'Service', exact: true }).click();
      await ended(page, DIAGRAM_ONE);
      await expect.poll(() => typesOn(page)).toEqual(['database', 'service']);
      await expect
        .poll(() => typesIn(page, DIAGRAM_ONE), { timeout: 10_000 })
        .toEqual(['database', 'service']);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });

    test('"Reverse" an edge', async ({ page }) => {
      await begin(page, 'edge');
      await byTestId(page, 'inspector-reverse').click();
      await ended(page, DIAGRAM_ONE);
      await expect
        .poll(async () => (await disk(page)).sheets[DIAGRAM_ONE]!.edges[0], { timeout: 15_000 })
        .toMatchObject({ from: { node: 'n_b' }, to: { node: 'n_a' } });
      await expect(edges(page)).toHaveCount(1);
      await setDelay(page, 0);
      await expect(byTestId(page, 'contracts-entry')).toContainText('1');
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });
  });
}

test.describe('the unsaved changes question does not break a drag', () => {
  for (const reply of ['save', 'discard'] as const) {
    test(reply === 'save' ? '"Save"' : '"Don\'t save"', async ({ page }) => {
      await start(page, { autosave: false });
      const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

      await shiftAlpha(page);
      await expectState(page, 'dirty');
      await plus(page);
      const asked = await countDialogs(page);
      const seen = await watchPress(page, 'queue');
      const at = await drop(page, 'queue', 1200);

      expect(await seen()).toMatchObject({ open: [DIAGRAM_ONE], questions: 0 });
      await answer(page, reply);
      await ended(page, DIAGRAM_THREE);
      await expect.poll(() => typesOn(page)).toEqual(['queue']);
      await under(page, 'queue', at);
      expect(await asked()).toBe(1);
      expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
      const now = await placeOf(page, DIAGRAM_ONE, 'n_a');

      if (reply === 'save') {
        expect(now).not.toEqual(was);
      } else {
        expect(now).toEqual(was);
      }
    });
  }
});

test.describe('a question for other reasons also waits for the release', () => {
  // The answer after the fault is gone is in tests/editor/stale-project/create/gesture.test.ts: once refused, the page
  // storage stops writing to the snapshot
  test('autosave on, every write fails', async ({ page }) => {
    await start(page);
    const textX = (await disk(page)).texts[DIAGRAM_ONE];

    await page.evaluate(() => {
      const testWindow = window as unknown as { __SET__: typeof Storage.prototype.setItem };

      testWindow.__SET__ = Storage.prototype.setItem;

      Storage.prototype.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    });

    await shiftAlpha(page);
    await expectState(page, 'error', 10_000);
    await plus(page);
    const seen = await watchPress(page, 'queue');
    const at = await drop(page, 'queue', 1200);

    expect(await seen()).toMatchObject({ open: [DIAGRAM_ONE], questions: 0 });
    await expect(byTestId(page, 'leave-dialog')).toBeVisible();
    expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(textX);

    await page.evaluate(() => {
      const testWindow = window as unknown as { __SET__: typeof Storage.prototype.setItem };

      Storage.prototype.setItem = testWindow.__SET__;
    });

    await answer(page, 'discard');
    await expect.poll(() => openName(page)).toBe(DIAGRAM_THREE);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await under(page, 'queue', at);
  });

  test('no autosave, a slow Ctrl+S write is running and will fail', async ({ page }) => {
    await start(page, { autosave: false });
    await shiftAlpha(page);
    await expectState(page, 'dirty');
    const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

    await setDelay(page, SLOW);
    await refuseX(page);
    await page.keyboard.press('ControlOrMeta+s');
    await plus(page);
    await expectState(page, 'saving');
    const seen = await watchPress(page, 'queue');
    const at = await drop(page, 'queue', 1500);

    expect(await seen()).toMatchObject({ open: [DIAGRAM_ONE], questions: 0 });
    await expect(byTestId(page, 'leave-dialog')).toBeVisible({ timeout: 10_000 });
    await setDelay(page, 0);
    await answer(page, 'save');
    await ended(page, DIAGRAM_THREE);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await under(page, 'queue', at);
    expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
  });
});

test.describe('the previous schema is not left, and there is no question', () => {
  const WORK: Record<string, [(page: Page) => Promise<void>, (page: Page) => Promise<void>]> = {
    'an edge was drawn': [
      (page) => link(page, 'handle'),
      (page) => expect(edges(page)).toHaveCount(1),
    ],
    'a name was typed': [
      (page) => typeInName(page),
      (page) => expect(nodeByName(page, 'Alphaabc')).toHaveCount(1),
    ],
    'Alpha was moved': [shiftAlpha, async () => {}],
  };

  for (const [name, [work, kept]] of Object.entries(WORK)) {
    test(name, async ({ page }) => {
      await start(page, { autosave: false });
      const textX = (await disk(page)).texts[DIAGRAM_ONE];
      const beta = await centre(page, nodeByName(page, 'Beta'));

      await nodeByName(page, 'Beta').click();
      await page.keyboard.press('Shift+ArrowDown');
      await expectState(page, 'dirty');
      const moved = await centre(page, nodeByName(page, 'Beta'));

      expect(moved.y).toBeGreaterThan(beta.y);
      await selectAlpha(page);
      const alpha = await centre(page, nodeByName(page, 'Alpha'));

      await plus(page);
      const asked = await countDialogs(page);

      await work(page);
      await ended(page, DIAGRAM_ONE);
      await pause(page, 500);
      expect(await asked()).toBe(0);
      await kept(page);

      if (name === 'Alpha was moved') {
        expect((await centre(page, nodeByName(page, 'Alpha'))).x).toBeGreaterThan(alpha.x + 50);
      }

      expect((await centre(page, nodeByName(page, 'Beta'))).y).toBeCloseTo(moved.y, 0);
      await expectState(page, 'dirty');
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(textX);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
      await byTestId(page, 'btn-back').click();
      await expect(byTestId(page, 'leave-dialog-text')).toContainText(DIAGRAM_ONE);
      expect(await asked()).toBe(1);
      await answer(page, 'cancel');
    });
  }
});

test('X is saved by the same press on "Save": nothing to lose, no question', async ({ page }) => {
  await start(page, { autosave: false });
  const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

  await shiftAlpha(page);
  await expectState(page, 'dirty');
  await plus(page);
  const asked = await countDialogs(page);

  await byTestId(page, 'btn-save').click();
  await expect.poll(() => placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
  await pause(page, 500);
  expect(await asked()).toBe(0);
  await expect
    .poll(async () => (await disk(page)).names)
    .toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
});
