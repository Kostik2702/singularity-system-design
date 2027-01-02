import { describe, expect, it } from 'vitest';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import {
  isExactNumber,
  markExactNumbers,
  ownMarkPath,
  scanJsonText,
  unmarkExactNumbers,
} from './exact-number';
import { CONTRACT_FORM_KEYS, CONTRACT_FORM_WRITE_KEYS } from './keys';
import { readContract } from './read';

function mark(number: string): unknown {
  return JSON.parse(markExactNumbers(number));
}

describe('markExactNumbers', () => {
  it('gives back the same string when no number would be changed', () => {
    const json = String.raw`{"1e400": "-0", "a": "x\"1e400\\", "n": [1.0, 1E5, 0.5, -12, 9007199254740992, true, null]}`;

    expect(markExactNumbers(json)).toBe(json);
  });

  it('marks only the numbers outside texts that would be changed', () => {
    const json = String.raw`["a\"-0\\", -0, {"-0": 1e400}]`;

    expect(markExactNumbers(json)).toBe(
      String.raw`["a\"-0\\", {"\u0000n":"-0"}, {"-0": {"\u0000n":"1e400"}}]`,
    );
  });

  it('gives the text of the number back after an indented JSON.stringify', () => {
    const value = [mark('-0'), { a: mark('1e400'), b: 'x' }];

    expect(unmarkExactNumbers(JSON.stringify(value, null, 2))).toBe(
      '[\n  -0,\n  {\n    "a": 1e400,\n    "b": "x"\n  }\n]',
    );
  });

  it('gives it back after a JSON.stringify on one line too, a text of the same look stays', () => {
    const value = { a: [mark('1e400'), { b: mark('-0') }], c: '{"\u0000n": "1e400"}' };

    expect(unmarkExactNumbers(JSON.stringify(value))).toBe(
      String.raw`{"a":[1e400,{"b":-0}],"c":"{\"\u0000n\": \"1e400\"}"}`,
    );
  });

  it('a mark is told apart from a number and an ordinary object', () => {
    expect(isExactNumber(mark('1e400'))).toBe(true);
    expect([1, null, {}, { n: '1' }, 'n'].map(isExactNumber)).not.toContain(true);
  });
});

describe('ownMarkPath', () => {
  it('names the object that has the key, never the key, at any depth', () => {
    let deep: unknown = { '\u0000n': 1, other: 2 };

    for (let i = 0; i < 20000; i++) {
      deep = [deep];
    }

    expect(ownMarkPath(deep)).toBe('[0]'.repeat(20000));
    expect(ownMarkPath({ a: { b: [{ '\u0000n': '1' }] } })).toBe('a.b[0]');
    expect(ownMarkPath({ a: '\u0000n', n: [1] })).toBeNull();
  });

  it('finds a mark 20 000 lists deep, the path is 20 000 [0] and a file without a mark gives null', () => {
    let marked: unknown = { '\u0000n': '1e400' };
    let plain: unknown = { a: 1 };

    for (let i = 0; i < 20000; i++) {
      marked = [marked];
      plain = [plain];
    }

    const path = ownMarkPath(marked);

    expect(path).toHaveLength(60000);
    expect(path?.startsWith('[0][0]')).toBe(true);
    expect(path?.endsWith('[0]')).toBe(true);
    expect(path).toBe('[0]'.repeat(20000));
    expect(ownMarkPath(plain)).toBeNull();
  });
});

describe('a number in the place of a known part', () => {
  const VALID: Record<ContractFormKey, Record<string, unknown>> = {
    http: { method: 'GET', path: '/a' },
    grpc: { service: 'S', method: 'M', call: 'unary' },
    websocket: { message: { name: 'm', direction: 'forward' } },
    async: { name: 'm', direction: 'forward' },
    data: { operation: 'read', object: 'o' },
    generic: { operation: 'o' },
  };
  const contractOf = (form: ContractFormKey) => ({ id: 'c', form, ...VALID[form] });

  // Every known key of every form: a schema added later that takes the mark for an object of its own goes red here
  it.each(
    CONTRACT_FORM_KEYS.flatMap((formKey) =>
      CONTRACT_FORM_WRITE_KEYS[formKey].map((writeKey) => [formKey, writeKey]),
    ),
  )('%s: a marked number as %s makes the contract a damaged one', (form, key) => {
    const formKey = form as ContractFormKey;

    expect(readContract(contractOf(formKey)).isKnown).toBe(true);
    expect(readContract({ ...contractOf(formKey), [key!]: mark('1e400') })).toMatchObject({
      isKnown: false,
      reason: key === 'form' ? 'invalid' : expect.any(String),
    });
  });

  it('under a key the form does not know it stays a known contract', () => {
    const raw = { ...contractOf('http'), request: mark('1e400'), future: mark('-0') };

    expect(readContract(raw).isKnown).toBe(true);
  });
});

describe('scanJsonText', () => {
  it('counts the key-value pairs of the text, a colon inside a string not among them', () => {
    const json = String.raw`{"a:":":", "b": [{"c\":": 1}, ":"], "a:": -0}`;

    expect(scanJsonText(json)).toEqual({ marked: markExactNumbers(json), pairCount: 4 });
  });
});
