import { describe, expect, it } from 'vitest';
import { anchorId, cell, codeBlock, codeSpan, escapeLine, inline, paragraphs } from './text';

describe('text helpers', () => {
  it('escapes the specials of the existing markdown module and the starts of blocks', () => {
    expect(escapeLine('a | b *c* `d` _e_ [f] <g> \\')).toBe(
      'a \\| b \\*c\\* \\`d\\` \\_e\\_ \\[f\\] \\<g> \\\\',
    );
    expect(escapeLine('# h')).toBe('\\# h');
    expect(escapeLine('- item')).toBe('\\- item');
    expect(escapeLine('1. one')).toBe('1\\. one');
    expect(escapeLine('> quote')).toBe('\\> quote');
  });

  it('inline flattens line breaks', () => {
    expect(inline(' a\n  b\r\nc ')).toBe('a b c');
  });

  it('a cell keeps `|` out of the columns and turns line breaks into <br>', () => {
    expect(cell('a | b *c*')).toBe('a \\| b \\*c\\*');
    expect(cell('one\ntwo')).toBe('one<br>two');
    expect(cell('')).toBe('');
  });

  it('paragraphs keeps paragraphs and line breaks inside them', () => {
    expect(paragraphs('first\nsecond\n\n\nthird')).toEqual([['first\\', 'second'], ['third']]);
    expect(paragraphs('  \n ')).toEqual([]);
  });

  it('a code span is longer than any backtick run inside', () => {
    expect(codeSpan('a`b')).toBe('``a`b``');
    expect(codeSpan('`x')).toBe('`` `x ``');
    expect(codeSpan('  ')).toBe('');
  });

  it('a code block is labelled json only for JSON and fenced longer than its backticks', () => {
    expect(codeBlock('{"a":1}')).toEqual(['```json', '{"a":1}', '```']);
    expect(codeBlock('<login user="a"/>')).toEqual(['```', '<login user="a"/>', '```']);
    expect(codeBlock('x\n```\ny')).toEqual(['````', 'x\n```\ny', '````']);
    expect(codeBlock(' \n\t')).toBeNull();
  });

  it('an anchor id keeps plain ids and encodes the rest', () => {
    expect(anchorId('n_q1', 'c_2')).toBe('msg-n_q1-c_2');
    expect(anchorId('a b"<', 'c 1')).toBe('msg-a.20.b.22..3c.-c.20.1');
  });
});

/** The best of up to three runs, in ms: a slow machine gets another try, a quadratic pass never gets under. */
function fastest(run: () => unknown): number {
  let best = Infinity;

  for (let i = 0; i < 3 && best > 50; i += 1) {
    const start = performance.now();

    run();
    best = Math.min(best, performance.now() - start);
  }

  return best;
}

describe('long foreign texts (SSD-809)', () => {
  const spaced = `x${' '.repeat(100_000)}y`;

  it.each([
    ['inline', inline],
    ['codeSpan', codeSpan],
    ['codeBlock', codeBlock],
  ] as const)(
    '%s takes no longer than 50 ms on 100 000 spaces',
    (_name, transform) => {
      expect(fastest(() => transform(spaced))).toBeLessThanOrEqual(50);
    },
    60_000,
  );

  it('flattens a whitespace run only when it holds a line break', () => {
    expect(inline('a\n\n   b')).toBe('a b');
    expect(inline('a   b')).toBe('a   b');
    expect(codeSpan(' a\u00a0\u2028b\tc\n')).toBe('`a b\tc`');
    expect(codeBlock('\n \n  a  b\n\n c \u00a0\n\n')).toEqual(['```', '  a  b\n\n c', '```']);
  });

  it('fences 300 000 separate backticks by the longest run, wherever it is', () => {
    const example = `${'`a'.repeat(300_000)}${'`'.repeat(4)}`;

    expect(codeBlock(example)).toEqual(['`````', example, '`````']);
  });
});
