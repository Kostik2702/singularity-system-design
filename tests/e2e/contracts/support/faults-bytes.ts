import type { Page } from '@playwright/test';

const KEY = 'ssd.web-storage.v1';

/** Bytes of a storage file from the snapshot (null: no such file). */
export function bytesOf(page: Page, path: string): Promise<number[] | null> {
  return page.evaluate(
    ([key, filePath]) => {
      const snap = JSON.parse(window.sessionStorage.getItem(key ?? '') ?? '{"nodes":[]}') as {
        nodes: { path: string; data?: string }[];
      };
      const item = snap.nodes.find((node) => node.path === filePath);

      return item?.data === undefined
        ? null
        : [...atob(item.data)].map((character) => character.charCodeAt(0));
    },
    [KEY, path] as const,
  );
}

const BACKUP = /\.contracts\.\d{8}T\d{6}Z\.bak\.json$/;

export async function backupPaths(page: Page): Promise<string[]> {
  const all = await page.evaluate((key) => {
    const snap = JSON.parse(window.sessionStorage.getItem(key) ?? '{"nodes":[]}') as {
      nodes: { path: string; kind: string }[];
    };

    return snap.nodes.filter((node) => node.kind === 'file').map((node) => node.path);
  }, KEY);

  return all.filter((filePath) => BACKUP.test(filePath));
}
