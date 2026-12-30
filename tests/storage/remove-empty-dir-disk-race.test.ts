// @vitest-environment node
// A removal of an empty folder races a write into it: either the removal wins and the write fails loudly, or the
// write wins and the removal answers `not_empty`. A written file that is gone is lost, whatever the removal said.
// The two start in turn, so that both orders occur: a removal that takes contents loses the write-first files.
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

type Round =
  | { kind: 'removed' }
  | { kind: 'kept' }
  | { kind: 'lost'; told: string }
  | { kind: 'other'; told: string };

interface Target {
  folder: string;
  file: string;
  text: string;
}

async function removeAgainstWrite(adapter: NodeFsAdapter, { folder, file, text }: Target) {
  return Promise.allSettled([adapter.removeEmptyDir(folder), fs.writeFile(file, text)]);
}

async function writeAgainstRemove(adapter: NodeFsAdapter, { folder, file, text }: Target) {
  const [written, result] = await Promise.allSettled([
    fs.writeFile(file, text),
    adapter.removeEmptyDir(folder),
  ]);

  return [result, written] as const;
}

type Settled = PromiseSettledResult<void>;

function isFailedWith(settled: Settled, codes: string[]): boolean {
  return settled.status === 'rejected' && codes.includes(errnoOf(settled.reason) ?? '');
}

function statusOf(settled: Settled): string {
  return settled.status === 'fulfilled' ? 'ok' : `${errnoOf(settled.reason)}`;
}

async function runRound(adapter: NodeFsAdapter, root: string, round: number): Promise<Round> {
  const folder = path.join(root, `p${round}`);
  const file = path.join(folder, 'late.txt');
  const text = `v${round}`;

  await fs.mkdir(folder);
  const race = round % 2 === 0 ? removeAgainstWrite : writeAgainstRemove;
  const [removal, write] = await race(adapter, { folder, file, text });
  const content = await contentOf(file);

  if (write.status === 'fulfilled' && content !== text) {
    return {
      kind: 'lost',
      told: `round ${round}: written, now ${content}, removal ${removal.status}`,
    };
  }

  if (removal.status === 'fulfilled' && isFailedWith(write, ['ENOENT', 'EINVAL'])) {
    const isFolderLeft = await present(folder);

    if (!isFolderLeft) {
      return { kind: 'removed' };
    }
  }

  if (isFailedWith(removal, ['not_empty']) && write.status === 'fulfilled') {
    return { kind: 'kept' };
  }

  return {
    kind: 'other',
    told: `round ${round}: removal ${statusOf(removal)}, write ${statusOf(write)}`,
  };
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
      const result = await runRound(adapter, root, round);

      if (result.kind === 'removed') {
        removed += 1;
      } else if (result.kind === 'kept') {
        kept += 1;
      } else if (result.kind === 'lost') {
        lost.push(result.told);
      } else {
        other.push(result.told);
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
    // No minimum of either order: a single rmdir is so quick that the write may win no round on some machine.
    // A removal that takes contents is slower, and then its write-first rounds are many.
  });
});
