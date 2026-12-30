/// <reference lib="dom" />
// Leaving or closing the screen right after a drop, and actions while the schema is being created.
import { expect, test, type Page } from '@playwright/test';
import { edges, nameField } from '@tests/e2e/editor/support';
import type { Point } from '@/common/types/canvas/point';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import {
  expectState,
  failNextWrite,
  schemaItem,
  setDelay,
  byTestId,
} from '@tests/e2e/save/support';
import {
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
  SLOW,
  SPEEDS,
  getPaletteItem,
  pause,
  centre,
  emptySpot,
  typesOn,
  disk,
  typesIn,
  start,
  plus,
  placeOf,
  drop,
  link,
  typeInName,
  selectAlpha,
  ended,
  under,
  countDialogs,
  answer,
} from '@tests/e2e/save/gesture-support';

test.use({ locale: 'en-US' });

test.describe('leaving right after a drop, autosave on, slow', () => {
  for (const [name, where] of [
    ['"Back to projects"', null],
    ['schema Y', DIAGRAM_TWO],
    ['schema X', DIAGRAM_ONE],
  ] as const) {
    test(name, async ({ page }) => {
      await start(page);
      const asked = await countDialogs(page);

      await setDelay(page, SLOW);
      await plus(page);
      const way = await centre(
        page,
        where === null ? byTestId(page, 'btn-back') : schemaItem(page, where),
      );

      await drop(page, 'queue');
      await page.mouse.click(way.x, way.y);

      if (where === null) {
        await expect(byTestId(page, 'project-row')).toHaveCount(1, { timeout: 15_000 });
      } else {
        await expect
          .poll(async () => (await disk(page)).names, { timeout: 15_000 })
          .toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
        await expect
          .poll(() => typesIn(page, DIAGRAM_THREE), { timeout: 15_000 })
          .toEqual(['queue']);
        await ended(page, where);
        await setDelay(page, 0);
        await expect
          .poll(() => typesOn(page))
          .toEqual(where === DIAGRAM_ONE ? ['client', 'database'] : []);
      }

      expect(await typesIn(page, DIAGRAM_THREE)).toEqual(['queue']);
      expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
      expect(await asked()).toBe(0);
    });
  }
});

async function actWhileCreating(page: Page, act: string): Promise<Point | null> {
  let at: Point | null = null;

  if (act === 'click' || act === 'refused') {
    await getPaletteItem(page, 'queue').click();
  }

  if (act === 'drag') {
    at = await drop(page, 'queue', 400);
  }

  if (act === 'link') {
    await link(page, 'handle');
  }

  if (act === 'name') {
    await typeInName(page);
  }

  return at;
}

test.describe('leaving right after a drop, no autosave, slow', () => {
  for (const reply of ['cancel', 'save', 'discard'] as const) {
    test(reply, async ({ page }) => {
      await start(page, { autosave: false });
      const asked = await countDialogs(page);

      await setDelay(page, SLOW);
      await plus(page);
      const back = await centre(page, byTestId(page, 'btn-back'));

      await drop(page, 'queue');
      await page.mouse.click(back.x, back.y);
      await expect(byTestId(page, 'leave-dialog-text')).toContainText(DIAGRAM_THREE, {
        timeout: 15_000,
      });
      await setDelay(page, 0);
      await answer(page, reply);

      if (reply === 'cancel') {
        await ended(page, DIAGRAM_THREE);
        expect(await typesOn(page)).toEqual(['queue']);
        await expectState(page, 'dirty');
      } else {
        await expect(byTestId(page, 'project-row')).toHaveCount(1);
      }

      expect(await typesIn(page, DIAGRAM_THREE)).toEqual(reply === 'save' ? ['queue'] : []);
      expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
      expect(await asked()).toBe(1);
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`a rename by a click outside does not swallow the gesture, ${speed}`, () => {
    const rename = async (page: Page, name: string) => {
      await schemaItem(page, DIAGRAM_ONE).hover();
      await schemaItem(page, DIAGRAM_ONE).getByRole('button', { name: 'Rename' }).click();
      await diagramNameField(page).fill(name);
    };

    const three = ['client', 'database', 'queue'];

    for (const [name, title, act] of [
      ['a click on a type', 'Bills', 'click'],
      ['a duplicate name, a type dragged', DIAGRAM_TWO, 'drag'],
      ['edge', 'Bills', 'link'],
      ['a node name', 'Bills', 'name'],
      ['the write fails, a click on a type', 'Bills', 'refused'],
    ] as const) {
      test(name, async ({ page }) => {
        await start(page);
        await selectAlpha(page);
        await rename(page, title);
        await setDelay(page, delay);

        if (act === 'refused') {
          await failNextWrite(page);
        }

        const at = await actWhileCreating(page, act);

        if (act === 'refused') {
          await expect(page.getByRole('alert')).toHaveCount(1, { timeout: 10_000 });
          await expect(diagramNameField(page)).toHaveValue('Bills');
          expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
        } else {
          await ended(page, title, [title, DIAGRAM_TWO]);
        }

        if (act === 'link') {
          await expect(edges(page)).toHaveCount(1);
        } else if (act === 'name') {
          await expect(nameField(page)).toHaveValue('Alphaabc');
          await expect(nameField(page)).toBeFocused();
        } else {
          await expect.poll(() => typesOn(page)).toEqual(three);
        }

        if (at) {
          await under(page, 'queue', at);
        }
      });
    }
  });
}

test.describe('the previous schema does not change on a closed screen, slow', () => {
  const press = async (page: Page) => {
    for (const key of ['Delete', 'ArrowRight', 'ControlOrMeta+z']) {
      await page.keyboard.press(key);
    }
  };

  const clickSheet = async (page: Page) => {
    const point = await emptySpot(page);

    await page.mouse.click(point.x, point.y);
  };

  const clickType = async (page: Page) => {
    const point = await centre(page, getPaletteItem(page, 'queue'));

    await page.mouse.click(point.x, point.y);
  };

  const ROWS: Record<
    string,
    [(page: Page) => Promise<void>, (page: Page) => Promise<void>, string, string[], string[]]
  > = {
    '"+" and a click on a type': [
      async (page) => {
        await plus(page);
        await clickType(page);
      },
      clickSheet,
      DIAGRAM_THREE,
      [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
      ['queue'],
    ],
    '"+" and a click on the empty sheet': [
      async (page) => {
        await plus(page);
        await clickSheet(page);
      },
      clickSheet,
      DIAGRAM_THREE,
      [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
      [],
    ],
    'a rename by Enter': [
      async (page) => {
        await schemaItem(page, DIAGRAM_ONE).getByRole('button', { name: 'Rename' }).click();
        await diagramNameField(page).fill('Bills');
        await page.keyboard.press('Enter');
      },
      clickType,
      'Bills',
      ['Bills', DIAGRAM_TWO],
      ['client', 'database'],
    ],
    'deleting Y': [
      async (page) => {
        await schemaItem(page, DIAGRAM_TWO).getByRole('button', { name: 'Delete' }).click();
        await anyDialog(page).getByRole('button', { name: 'Delete' }).click();
        await expect(anyDialog(page)).toHaveCount(0);
      },
      clickType,
      DIAGRAM_ONE,
      [DIAGRAM_ONE],
      ['client', 'database'],
    ],
    'opening Y': [
      async (page) => {
        const point = await centre(page, schemaItem(page, DIAGRAM_TWO));

        await page.mouse.click(point.x, point.y);
      },
      clickType,
      DIAGRAM_TWO,
      [DIAGRAM_ONE, DIAGRAM_TWO],
      [],
    ],
  };

  for (const [name, [occupy, more, shown, list, types]] of Object.entries(ROWS)) {
    test(name, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      const place = await placeOf(page, DIAGRAM_ONE, 'n_a');

      await setDelay(page, SLOW);
      await occupy(page);
      await press(page);
      await more(page);
      expect((await disk(page)).names, 'the action was still running').not.toEqual(
        shown === DIAGRAM_TWO ? [] : list,
      );
      await ended(page, shown, list);
      await pause(page, 1500);
      await expect.poll(() => typesOn(page)).toEqual(types);
      const { sheets } = await disk(page);
      const sheet = sheets[shown === 'Bills' ? 'Bills' : DIAGRAM_ONE]!;

      expect(sheet.nodes.map((node) => node.type).sort()).toEqual(['client', 'database']);
      expect(sheet.layout.nodes.n_a).toEqual(place);

      if (types.length === 2) {
        await expect(byTestId(page, 'btn-undo')).toBeDisabled();
      }
    });
  }
});
