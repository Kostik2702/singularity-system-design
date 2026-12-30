/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test';
import { byTestId, connect, edges, openEmptySheet, place, rectOf, type Point } from './support';

export function ghosts(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint-ghost');
}

/** The drawn path of the first link. */
export function edgePath(page: Page): Locator {
  return edges(page).first().locator('.react-flow__edge-path').first();
}

/** A point of the first link on the screen; `share` is a fraction of the path length. */
export async function onLine(page: Page, share: number): Promise<Point> {
  return edgePath(page).evaluate((element, fraction) => {
    const path = element as unknown as SVGPathElement;
    const matrix = path.getScreenCTM();

    if (!matrix) {
      throw new Error('the line is not drawn');
    }

    const point = path.getPointAtLength(path.getTotalLength() * fraction);

    return {
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    };
  }, share);
}

/** Sheet coordinates of a handle or a ghost, read from its transform. */
export async function bendOf(handle: Locator): Promise<Point> {
  const transform = (await handle.getAttribute('transform')) ?? '';
  const match = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(transform);

  if (!match) {
    throw new Error(`no translate in "${transform}"`);
  }

  return { x: Number(match[1]), y: Number(match[2]) };
}

export async function centreOf(locator: Locator): Promise<Point> {
  const bounds = await rectOf(locator);

  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

export function pressRedo(page: Page): Promise<void> {
  return page.keyboard.press('ControlOrMeta+Shift+z');
}

/** Service "Alpha" and database "Beta" on different levels, so the link between them is a Z line. */
export async function linkPair(page: Page) {
  const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
  const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);

  return { first, second };
}

export async function openLinkedSheet(page: Page) {
  await openEmptySheet(page);

  return linkPair(page);
}
