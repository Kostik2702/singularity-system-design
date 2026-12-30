/// <reference lib="dom" />
// The key of a ghost is stable between renders: a recreated node would break its hover and its drag.
import { expect, test } from '@playwright/test';
import { centreOfLocator } from '@tests/e2e/shared/geometry';
import { bendHandles, blank } from '@tests/e2e/editor/support';
import { ghosts, onLine, openLinkedSheet } from './waypoints-support';

type Marked = Element & { __mark?: string };

test.use({ locale: 'en-US' });

test('K1: a ghost whose place did not change is the same DOM node while a neighbouring handle is dragged', async ({
  page,
}) => {
  await openLinkedSheet(page);
  await blank(page);
  const line = await onLine(page, 0.2);

  await page.mouse.click(line.x, line.y);
  const firstPoint = await onLine(page, 0.35);

  await page.mouse.dblclick(firstPoint.x, firstPoint.y);
  const secondPoint = await onLine(page, 0.85);

  await page.mouse.dblclick(secondPoint.x, secondPoint.y);
  await expect(bendHandles(page)).toHaveCount(2);
  const before = await ghosts(page).evaluateAll((elements) =>
    elements.map((element) => {
      (element as Marked).__mark = element.getAttribute('transform') ?? '';

      return element.getAttribute('transform');
    }),
  );
  const centre = await centreOfLocator(bendHandles(page).first());

  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 20, centre.y, { steps: 4 });
  await page.mouse.move(centre.x + 40, centre.y, { steps: 4 });
  const during = await ghosts(page).evaluateAll((elements) =>
    elements.map((element) => ({
      at: element.getAttribute('transform'),
      mark: (element as Marked).__mark ?? null,
    })),
  );

  await page.mouse.up();
  // Control: the ghosts at the dragged handle moved (new place = new node), so the check is not empty
  expect(
    during.some((drawn) => drawn.mark === null),
    'some ghost moved with the handle',
  ).toBe(true);
  // The ghosts far from the handle did not move: they are the very nodes marked before the drag
  const unmoved = during.filter((drawn) => drawn.at !== null && before.includes(drawn.at));

  expect(unmoved.length, 'at least one ghost keeps its place').toBeGreaterThan(0);

  for (const drawn of unmoved) {
    expect(drawn.mark, `ghost at ${drawn.at} is the same DOM node`).toBe(drawn.at);
  }
});
