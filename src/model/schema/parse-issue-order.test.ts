import { describe, expect, it } from 'vitest';
import { reservedKeyIssues } from './parse';

describe('reservedKeyIssues', () => {
  it('lists the reserved keys of sibling objects in the order of the document', () => {
    // Parsed from text so that "__proto__" is an own key
    const input: unknown = JSON.parse(
      `{"nodes":[{"__proto__":1},{"__proto__":1},{"__proto__":1}],
        "edges":[{"__proto__":1}],"layout":{"__proto__":1}}`,
    );

    const paths = reservedKeyIssues(input).map((issue) => issue.path);

    expect(paths).toEqual([
      'nodes[0].__proto__',
      'nodes[1].__proto__',
      'nodes[2].__proto__',
      'edges[0].__proto__',
      'layout.__proto__',
    ]);
  });
});
