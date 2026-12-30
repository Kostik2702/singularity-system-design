import type { Locator } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';
import { rectOf } from '@tests/e2e/editor/support';

export async function centreOfLocator(locator: Locator): Promise<Point> {
  const bounds = await rectOf(locator);

  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

export function centreOfBox(box: { x: number; y: number; width: number; height: number }): Point {
  return {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  };
}
