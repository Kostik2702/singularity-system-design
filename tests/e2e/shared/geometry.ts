import type { Locator } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';
import { rectOf } from '@tests/e2e/editor/support';
import type { ScreenRect } from './types';

export async function centreOfLocator(locator: Locator): Promise<Point> {
  return centreOfBox(await rectOf(locator));
}

export function centreOfBox(box: ScreenRect): Point {
  return {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  };
}
