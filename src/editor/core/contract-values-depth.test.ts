import { describe, expect, it } from 'vitest';
import { assertContractValue } from './contract-values';

/** `levels` objects one inside another. */
function nested(levels: number): unknown {
  let value: unknown = 'leaf';

  for (let i = 0; i < levels; i += 1) {
    value = { in: value };
  }

  return value;
}

describe('the refusal of a value nested too deep', () => {
  it('names the key where an object met before goes past the limit', () => {
    const tall = nested(199);
    // at `a` it fits in the 200 levels, one level deeper at `c` it does not
    const value = { a: tall, b: { c: tall } };

    const run = () => assertContractValue(['x-note'], value);

    expect(run).toThrow('The key "c" in "x-note" takes data nested no deeper than 200 levels');
  });
});
