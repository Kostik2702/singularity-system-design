// SSD-733 WITNESS (red, stays in the copy): architecture.md 3.5 table, row "blocked newer_version, любой индекс" —
// "отказ без повторного чтения". The second click on "Reverse" reads the C file again.
import { promises as fs } from 'node:fs';
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setup } from './hook';
import type { WorldOptions } from './support';

afterEach(cleanup);

async function newer({ cAbs }: Parameters<NonNullable<WorldOptions['before']>>[0]) {
  const contract = JSON.parse(await fs.readFile(cAbs, 'utf8')) as Record<string, unknown>;

  await fs.writeFile(cAbs, JSON.stringify({ ...contract, formatVersion: 999 }, null, 2), 'utf8');
}

function st(world: Awaited<ReturnType<typeof setup>>['w']) {
  return world.open().store.getState();
}

describe('witness', () => {
  it('M7 blocked newer_version: the second click is refused without a second read', async () => {
    const { w, click, reads } = await setup({ enter: false, before: newer });

    await click('in');
    const first = reads();

    await click('in');
    expect({ first, second: reads() - first, kind: st(w).contracts.kind }).toEqual({
      first: 1,
      second: 0,
      kind: 'blocked',
    });
  });
});
