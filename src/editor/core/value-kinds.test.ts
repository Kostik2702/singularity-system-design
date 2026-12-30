import { describe, expect, it } from 'vitest';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { CONTRACT_FORM_WRITE_KEYS, CONTRACT_PART_KEYS } from '@/model/contracts';
import { ModelError } from '@/model/ops';
import { createField } from '@/model/fixtures-contracts';
import { assertContractValue, valueKindOf } from './contract-values';
import { MISSING, part } from './testing/contract-parts';

describe('valueKindOf: the kind of the value by the key', () => {
  const rows: [string, ContractPath, ReturnType<typeof valueKindOf>][] = [
    ['text of a contract', ['title'], 'text'],
    ['text of the form', ['path'], 'text'],
    ['text of a field', ['body', part, 'name'], 'text'],
    ['text of a field by an index', ['body', 0, 'type'], 'text'],
    ['text of a field of a response', ['responses', part, 'body', part, 'name'], 'text'],
    ['flag of a field', ['payload', part, 'required'], 'boolean'],
    ['flag of a field of a gRPC message', ['request', 'fields', part, 'required'], 'boolean'],
    ['code of a response is a number', ['responses', part, 'status'], 'number'],
    ['status of a gRPC error is a text', ['errors', part, 'status'], 'text'],
    ['direction of an async message', ['direction'], 'direction'],
    ['direction of the first WebSocket message', ['message', 'direction'], 'direction'],
    ['direction of a reply', ['replies', part, 'direction'], 'direction'],
    ['text of a gRPC message', ['request', 'message'], 'text'],
    ['a block of fields', ['query'], 'list'],
    ['a list of responses', ['responses'], 'list'],
    ['an object of responsibility', ['responsibility'], 'object'],
    ['the text of responsibility', ['responsibility', 'to'], 'text'],
    ['a key the table does not know', ['x-newer'], null],
    ['a key under a key the table does not know', ['x-newer', 'inner'], null],
    ['a path that ends in a part, not in a key', ['body', part], null],
    ['a path that ends in an index', ['body', 0], null],
    ['an empty path', [], null],
  ];

  it.each(rows)('%s', (_name, path, kind) => {
    expect(valueKindOf(path)).toBe(kind);
  });

  it('every key a form writes has a kind (a new key of a form that is not in the table fails here)', () => {
    const unknown = Object.entries(CONTRACT_FORM_WRITE_KEYS).flatMap(([form, keys]) =>
      keys
        .filter((key) => key !== 'id' && key !== 'form' && valueKindOf([key]) === null)
        .map((key) => `${form}.${key}`),
    );

    expect(unknown).toEqual([]);
  });

  it('every key of a part of a contract has a kind, under every block that holds the part', () => {
    const topLists = Object.values(CONTRACT_FORM_WRITE_KEYS)
      .flat()
      .filter((key) => valueKindOf([key]) === 'list');
    const fieldBlocks = [
      ...new Set(topLists.filter((key) => !['responses', 'replies', 'errors'].includes(key))),
    ].map((key) => [key]);
    // The blocks of fields inside the parts that have them
    const nested = [
      ['responses', part, 'headers'],
      ['responses', part, 'body'],
      ['request', 'fields'],
      ['response', 'fields'],
      ['message', 'fields'],
      ['replies', part, 'fields'],
    ] satisfies ContractPath[];
    const missing: string[] = [];
    const check = (base: ContractPath, keys: readonly string[]) => {
      for (const key of keys) {
        if (key !== 'id' && valueKindOf([...base, key]) === null) {
          missing.push(
            [...base, key].map((step) => (typeof step === 'string' ? step : '#')).join('.'),
          );
        }
      }
    };

    expect(fieldBlocks.length).toBeGreaterThanOrEqual(10);

    for (const block of [...fieldBlocks, ...nested]) {
      check([...block, part], CONTRACT_PART_KEYS.field);
    }

    check(['errors', part], [...CONTRACT_PART_KEYS.code, ...CONTRACT_PART_KEYS.grpcError]);
    check(['responses', part], CONTRACT_PART_KEYS.httpResponse);
    check(['message'], CONTRACT_PART_KEYS.wsMessage);
    check(['replies', part], CONTRACT_PART_KEYS.wsReply);
    check(['request'], CONTRACT_PART_KEYS.grpcPart);
    check(['response'], CONTRACT_PART_KEYS.grpcPart);
    check(['responsibility'], CONTRACT_PART_KEYS.responsibility);
    expect(missing).toEqual([]);
  });
});

describe('assertContractValue', () => {
  const refused = (path: ContractPath, value: unknown) => {
    try {
      assertContractValue(path, value);
    } catch (error) {
      expect(error).toBeInstanceOf(ModelError);

      return (error as ModelError).code;
    }

    return null;
  };

  it.each([
    [['title'], 42],
    [['title'], null],
    [['title'], true],
    [['title'], ['a']],
    [['title'], { a: 1 }],
    [['body', part, 'required'], 'true'],
    [['body', part, 'required'], 1],
    [['responses', part, 'status'], '200'],
    [['responses', part, 'status'], Number.NaN],
    [['responses', part, 'status'], Number.POSITIVE_INFINITY],
    [['direction'], 'sideways'],
    [['direction'], 1],
    [['query'], 'text'],
    [['query'], { id: 'q1' }],
    [['responsibility'], ['from']],
    [['responsibility'], 'billing'],
    [['responsibility'], null],
  ] satisfies [ContractPath, unknown][])('refuses %j = %j (invalid_path)', (path, value) => {
    expect(refused(path, value)).toBe('invalid_path');
  });

  it.each([
    [['title'], 'text'],
    [['title'], ' padded \n'],
    [['body', part, 'required'], true],
    [['body', part, 'required'], false],
    [['responses', part, 'status'], 404],
    [['responses', part, 'status'], 0],
    [['direction'], 'forward'],
    [['direction'], 'backward'],
    [['query'], []],
    [['query'], [createField('q1')]],
    [['responsibility'], { to: 'billing' }],
  ] satisfies [ContractPath, unknown][])('lets %j = %j through', (path, value) => {
    expect(refused(path, value)).toBeNull();
  });

  it('lets a blank value of any key through: clearing is the model’s to judge', () => {
    for (const path of [
      ['title'],
      ['body', part, 'required'],
      ['responses', part, 'status'],
      ['query'],
      ['responsibility'],
      ['direction'],
    ] satisfies ContractPath[]) {
      expect(refused(path, '')).toBeNull();
      expect(refused(path, MISSING)).toBeNull();
    }
  });

  it('does not constrain a key the table does not know, nor a path the model will refuse itself', () => {
    expect(refused(['x-newer'], 42)).toBeNull();
    expect(refused(['body', part], 42)).toBeNull();
  });
});
