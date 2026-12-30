// A contracts file of a newer version refuses the reversal without being read again: the second click on "Reverse" must
// not read it.
import { promises as fs } from 'node:fs';
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setup } from './hook';
import type { WorldOptions } from './support';

afterEach(cleanup);

async function newer({
  contractsAbsolutePath,
}: Parameters<NonNullable<WorldOptions['before']>>[0]) {
  const contract = JSON.parse(await fs.readFile(contractsAbsolutePath, 'utf8')) as Record<
    string,
    unknown
  >;

  await fs.writeFile(
    contractsAbsolutePath,
    JSON.stringify({ ...contract, formatVersion: 999 }, null, 2),
    'utf8',
  );
}

function stateOf(world: Awaited<ReturnType<typeof setup>>['world']) {
  return world.open().store.getState();
}

describe('a file of a newer version', () => {
  it('blocked newer_version: the second click is refused without a second read', async () => {
    const { world, click, reads } = await setup({ isEntered: false, before: newer });

    await click('in');
    const first = reads();

    await click('in');
    expect({ first, second: reads() - first, kind: stateOf(world).contracts.kind }).toEqual({
      first: 1,
      second: 0,
      kind: 'blocked',
    });
  });
});
