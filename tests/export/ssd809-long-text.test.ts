// SSD-809 (FR-3, NFR-1; S-7, S-8, S-13): long foreign texts in a Markdown export. Expected lines are written by hand
// from the ticket; the comparison with the old patterns copies them from commit 42eb96c.
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { codeBlock, codeSpan, inline } from '@/export/contracts/text';
import { createContractsMarkdown } from '@/export/contracts';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import { exportSchemaMarkdown } from '@/export/markdown';
import { emptyContractsFile } from '@/model/contracts';
import { blankSchema } from '@/model/fixtures';

const LABELS = { nodes: 'Nodes', edges: 'Edges', notes: 'Notes', schemas: 'Schemas', fields: {} };
const renderer = createContractsMarkdown(RU_LABELS);

type Place = 'node' | 'title' | 'operation' | 'example' | 'description' | 'field';

/** The spec of one schema with `text` in one place. */
function spec(place: Place, text: string): string {
  const at = (candidate: Place, other: string) => (place === candidate ? text : other);
  const schema = blankSchema({
    nodes: [
      { id: 'a', type: 'service', name: at('node', 'A') },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e', type: 'custom', from: { node: 'a' }, to: { node: 'b' } }],
  });
  const contract = {
    id: 'c',
    form: 'generic',
    title: at('title', 'T'),
    operation: at('operation', 'op'),
    inputExample: at('example', ''),
    description: at('description', ''),
    input: [{ id: 'f', name: 'n', type: 'int', description: at('field', '') }],
  };
  const doc = { ...emptyContractsFile('s'), edges: { e: [contract] } } as unknown as ContractsFile;

  return exportSchemaMarkdown(schema, LABELS, { doc, renderer });
}

function lines(text: string) {
  return text.split('\n');
}

describe('S-7: the text is the same byte for byte', () => {
  it('a contract title with a line break is one space', () => {
    expect(lines(spec('title', 'a\n\n   b'))).toContain('#### a b');
  });
  it('a contract title without a line break keeps its spaces', () => {
    expect(lines(spec('title', 'a   b'))).toContain('#### a   b');
  });
  it('a node name with U+00A0 and U+2028', () => {
    expect(lines(spec('node', 'a\u00a0\u2028b'))).toContain('- **a b** (service)');
  });
  it('an operation between a space and line breaks', () => {
    expect(spec('operation', ' a\r\nb\n')).toContain('`a b`');
  });
  it('an example keeps its indent, loses the blank lines and the tail', () => {
    expect(spec('example', '\n\n  x\ny  \n\n  \n')).toContain('\n```\n  x\ny\n```\n');
  });
  it('spaces inside the lines of an example stay', () => {
    expect(spec('example', 'a  b\nc  d\ne  f')).toContain('\n```\na  b\nc  d\ne  f\n```\n');
  });
});

// the expressions of 42eb96c
const SPECIAL = /[\\`*_[\]<|]/g;

function oldFlat(text: string) {
  return text.replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ').trim();
}

function oldInline(text: string) {
  return oldFlat(text)
    .replace(SPECIAL, '\\$&')
    .replace(/^[#>+\-=~]/, '\\$&')
    .replace(/^(\d+)([.)])/, '$1\\$2');
}

function oldCodeSpan(text: string) {
  const flat = oldFlat(text);

  if (flat === '') {
    return '';
  }

  const fence = '`'.repeat(
    Math.max(0, ...(flat.match(/`+/g) ?? []).map((backticks) => backticks.length)) + 1,
  );
  const pad = flat.startsWith('`') || flat.endsWith('`') ? ' ' : '';

  return `${fence}${pad}${flat}${pad}${fence}`;
}

function oldCodeBody(text: string) {
  return text
    .replace(/\r\n|[\r\u2028\u2029]/g, '\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .replace(/\s+$/, '');
}

function oldNodeName(text: string) {
  return oldFlat(text).replace(SPECIAL, '\\$&').replace(/^#/, '\\#');
}

const SEED = 809_2026;
const ALPHABET = [
  ' ',
  ' ',
  ' ',
  '\t',
  '\v',
  '\f',
  '\u00a0',
  '\u3000',
  '\u200b',
  '\u0085',
  '\ufeff',
  '\r',
  '\n',
  '\u2028',
  '\u2029',
  '`',
  '`',
  '"',
  "'",
  'a',
  'я',
  '#',
  '1',
  '.',
  '|',
  '*',
];

function randomTexts(count: number): string[] {
  let state = SEED;
  const next = (total: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return Math.floor((state / 2 ** 32) * total);
  };

  const out = Array.from({ length: count }, () =>
    Array.from({ length: next(24) }, () => ALPHABET[next(ALPHABET.length)]!).join(''),
  );

  return [
    ...out,
    '',
    '   ',
    ' \r ',
    '\u0085',
    '\ufeff',
    '\u200b',
    'a\rb',
    ' ` ',
    '`  ',
    '\u2028`\u2028',
  ];
}

describe('S-7: random texts against the patterns of 42eb96c', () => {
  const texts = randomTexts(2000);

  it('the sample holds what it is meant to hold', () => {
    for (const character of ['\u0085', '\ufeff', '\u200b', '\u2028']) {
      expect(texts.some((text) => text.includes(character))).toBe(true);
    }

    expect(texts.some((text) => /\r(?!\n)/.test(text))).toBe(true);
    expect(texts.some((text) => / `|` /.test(text))).toBe(true);
    expect(texts.some((text) => text !== '' && text.trim() === '')).toBe(true);
  });

  it('inline, codeSpan and the body of a code block', () => {
    for (const text of texts) {
      const where = `seed ${SEED}: ${JSON.stringify(text)}`;

      expect(inline(text), where).toBe(oldInline(text));
      expect(codeSpan(text), where).toBe(oldCodeSpan(text));
      expect(codeBlock(text)?.[1] ?? '', where).toBe(oldCodeBody(text));
    }
  });

  it('the node name of the schema spec', () => {
    for (const text of texts) {
      const line = `- **${oldNodeName(text) || 'n'}** (service)`;
      const out = exportSchemaMarkdown(
        blankSchema({ nodes: [{ id: 'n', type: 'service', name: text }] }),
        LABELS,
      );

      expect(out, `seed ${SEED}: ${JSON.stringify(text)}`).toContain(`## Nodes\n${line}\n`);
    }
  });
});

describe('S-8: 100 000 spaces', () => {
  const spaced = `x${' '.repeat(100_000)}y`;

  it.each(['node', 'title', 'operation', 'example', 'description', 'field'] as const)(
    'in the %s: the best of five is at most 50 ms',
    (place) => {
      let best = Infinity;
      let out = '';

      for (let i = 0; i < 5; i += 1) {
        const start = performance.now();

        out = spec(place, spaced);
        best = Math.min(best, performance.now() - start);
      }

      process.stdout.write(`S-8 ${place}: ${best.toFixed(2)} ms\n`);
      expect(out).toMatch(/x {100000}y|x y/);
      expect(best).toBeLessThanOrEqual(50);
    },
    120_000,
  );
});

describe('S-13: 300 000 backticks in an example', () => {
  it('the whole example is written between fences of five', () => {
    const example = `${'`a'.repeat(300_000)}b${'`'.repeat(4)}`;
    const out = spec('example', example);

    expect(out).toContain(`\n\`\`\`\`\`\n${example}\n\`\`\`\`\`\n`);
  });
});
