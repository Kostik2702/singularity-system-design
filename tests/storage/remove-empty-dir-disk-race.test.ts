// @vitest-environment node
// SSD-413 acceptance, carried over by SSD-423: removeEmptyDir on a real disk never takes a file that is written into
// the folder at the same moment. Each round races the removal of an empty folder against a write of a file into it;
// two orders are allowed and nothing else:
//   - the removal came first: it succeeded, the write failed loudly (ENOENT, or EINVAL on macOS when the folder goes
//     while the file is being made), and the folder is gone;
//   - the write came first: the removal answered not_empty, and the file is there with what was written.
// A round where the write succeeded and the file is not there is a lost file, whatever the removal answered.
// The rounds start the removal first and the write first in turn, so that both orders occur on any machine: the
// write-first rounds are the ones where a removal that takes contents (rm recursive) loses the file.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { StorageError } from '@/storage/errors';
import { NodeFsAdapter } from './node-fs-adapter';

const ROUNDS = 300;

const roots: string[] = [];

afterAll(async () => {
  for (const root of roots) {
    await fs.rm(root, { recursive: true, force: true });
  }
});

function errnoOf(reason: unknown): string {
  if (reason instanceof StorageError) {
    return reason.code;
  }

  if (typeof reason === 'object' && reason !== null && 'code' in reason) {
    return String((reason as { code: unknown }).code);
  }

  return `raw:${String(reason)}`;
}

async function contentOf(file: string): Promise<string> {
  return fs.readFile(file, 'utf8').then(
    (text) => text,
    (error: unknown) => `<${errnoOf(error)}>`,
  );
}

async function present(target: string): Promise<boolean> {
  return fs.lstat(target).then(
    () => true,
    () => false,
  );
}

describe('node fs: removeEmptyDir against a write into the folder', () => {
  it(`a written file is never lost (${ROUNDS} rounds)`, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd423-race-'));

    roots.push(root);
    const adapter = new NodeFsAdapter();
    const lost: string[] = [];
    const other: string[] = [];
    let removed = 0;
    let kept = 0;

    for (let round = 0; round < ROUNDS; round++) {
      const folder = path.join(root, `p${round}`);
      const file = path.join(folder, 'late.txt');
      const text = `v${round}`;

      await fs.mkdir(folder);
      const [removal, write] =
        round % 2 === 0
          ? await Promise.allSettled([adapter.removeEmptyDir(folder), fs.writeFile(file, text)])
          : await Promise.allSettled([
              fs.writeFile(file, text),
              adapter.removeEmptyDir(folder),
            ]).then(([written, result]) => [result, written] as const);
      const content = await contentOf(file);

      if (write.status === 'fulfilled' && content !== text) {
        lost.push(`round ${round}: written, now ${content}, removal ${removal.status}`);
        continue;
      }

      if (
        removal.status === 'fulfilled' &&
        write.status === 'rejected' &&
        ['ENOENT', 'EINVAL'].includes(errnoOf(write.reason)) &&
        !(await present(folder))
      ) {
        removed += 1;
      } else if (
        removal.status === 'rejected' &&
        errnoOf(removal.reason) === 'not_empty' &&
        write.status === 'fulfilled'
      ) {
        kept += 1;
      } else {
        const removalWas = removal.status === 'fulfilled' ? 'ok' : `${errnoOf(removal.reason)}`;
        const writeWas = write.status === 'fulfilled' ? 'ok' : `${errnoOf(write.reason)}`;

        other.push(`round ${round}: removal ${removalWas}, write ${writeWas}`);
      }
    }

    if (process.env.SSD423_RACE_OUT) {
      await fs.writeFile(
        process.env.SSD423_RACE_OUT,
        JSON.stringify({ removed, kept, lost: lost.length }),
      );
    }

    expect(lost, 'a written file went with its folder').toEqual([]);
    expect(other, 'a round ended in neither allowed order').toEqual([]);
    expect(removed + kept).toBe(ROUNDS);
    // No minimum is asked of either order: a single rmdir is so quick that the write wins only a few rounds in a
    // hundred, and a machine where it wins none must not turn the test red. A removal that takes contents is
    // slower, and its write-first rounds are many (SSD-423: 279 of 300 files lost under rm recursive).
  });
});
