import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import { serializeContractsSliced } from './index';

afterEach(() => vi.restoreAllMocks());

function docOfEdges(count: number): ContractsFile {
  const edges = Object.fromEntries(Array.from({ length: count }, (_, i) => [`e_${i + 1}`, []]));

  return { formatVersion: 1, schemaId: 'sch_1', edges };
}

describe('serializeContractsSliced: the clock of a slice', () => {
  it('counts a slice from the return of control, not from the moment it was given away', async () => {
    let now = 0;
    let yields = 0;

    // every reading is one millisecond of work, the page keeps the thread for 100 ms
    vi.spyOn(performance, 'now').mockImplementation(() => {
      now += 1;

      return now;
    });

    await serializeContractsSliced(docOfEdges(20), {
      yieldToMain: async () => {
        yields += 1;
        now += 100;
      },
    });

    expect(yields).toBe(2);
  });
});
