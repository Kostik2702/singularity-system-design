// Every test of the calling file starts on a disk held by the test and ends without a single error of the page.
import { expect, test } from '@playwright/test';
import { heldDisk } from './held-support';

export function holdDiskWithoutErrors(message?: string): void {
  let errors: string[] = [];

  test.beforeEach(async ({ page }) => {
    errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await heldDisk(page);
  });

  test.afterEach(() => expect(errors, message).toEqual([]));
}
