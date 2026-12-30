import { enablePatches, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import { createField, createHttpEntry, createMessage } from '@/model/fixtures-contracts';
import { setContractValue } from './ops';
import { graph, type Doc, docOf, run, expectRejected, list } from './testing/documents';

enablePatches();

describe('setContractValue', () => {
  const doc = docOf({
    web: [
      createHttpEntry('a', {
        title: 'Old',
        description: 'd',
        body: [createField('f1'), createField('f2')],
        responses: [{ id: 'r1', status: 200, headers: [createField('h1')] }],
      }),
    ],
  });
  const set = (path: (string | number | { id: string })[], value: unknown, contractsDoc: Doc) =>
    setContractValue(contractsDoc, graph, { edgeId: 'web', contractId: 'a', path, value });

  it('replaces and adds a value, nothing is trimmed', () => {
    const next = run(doc, (draft) => set(['title'], '  New \n', draft));

    expect(list(next, 'web')[0]!['title']).toBe('  New \n');
    const added = run(doc, (draft) => set(['example'], '{"a": 1}\n\n', draft));

    expect(list(added, 'web')[0]!['example']).toBe('{"a": 1}\n\n');
  });

  it('an empty string and undefined remove the key; the order of the other keys stays (reverse patch is exact)', () => {
    for (const value of ['', undefined]) {
      const next = run(doc, (draft) => set(['title'], value, draft));

      expect(Object.keys(list(next, 'web')[0]!)).not.toContain('title');
    }
  });

  it('a required key of the form keeps an empty text instead of losing the key (7.4)', () => {
    const doc2 = docOf({ web: [createHttpEntry('a', { body: [createField('f1')] })] });

    for (const value of ['', undefined]) {
      const path = run(doc2, (draft) => set(['path'], value, draft));

      expect(list(path, 'web')[0]).toEqual(
        createHttpEntry('a', { path: '', body: [createField('f1')] }),
      );
      expect(Object.keys(list(path, 'web')[0]!)).toEqual(Object.keys(list(doc2, 'web')[0]!));
      const part = run(doc2, (draft) => set(['body', { id: 'f1' }, 'name'], value, draft));

      expect((list(part, 'web')[0]!['body'] as unknown[])[0]).toEqual({
        id: 'f1',
        name: '',
        type: 'string',
      });
    }

    const method = run(doc2, (draft) => set(['method'], '', draft));

    expect(list(method, 'web')[0]!['method']).toBe('');
  });

  it('a required key that is not there yet is written as an empty text; a key the form does not know is removed', () => {
    const noPath = docOf({ web: [{ id: 'a', form: 'http', method: 'GET' }] });

    expect(
      list(
        run(noPath, (draft) => set(['path'], '', draft)),
        'web',
      )[0],
    ).toEqual({
      id: 'a',
      form: 'http',
      method: 'GET',
      path: '',
    });
    const extra = docOf({
      web: [createHttpEntry('a', { 'x-extra': 'v', body: [createField('f1')] })],
    });

    expect(
      Object.keys(
        list(
          run(extra, (draft) => set(['x-extra'], '', draft)),
          'web',
        )[0]!,
      ),
    ).not.toContain('x-extra');
    const unknownForm = docOf({ web: [{ id: 'a', form: 'future', name: 'n' }] });

    expect(
      Object.keys(
        list(
          run(unknownForm, (draft) => set(['name'], '', draft)),
          'web',
        )[0]!,
      ),
    ).toEqual(['id', 'form']);
  });

  it('a required key that takes no text cannot be cleared: invalid_path, nothing is written', () => {
    const doc3 = docOf({
      out: [createMessage('a', 'M', { direction: 'forward' })],
      web: [{ id: 'w', form: 'websocket', message: { name: 'ping', direction: 'forward' } }],
    });

    for (const value of ['', undefined]) {
      expectRejected(doc3, 'invalid_path', (draft) =>
        setContractValue(draft, graph, {
          edgeId: 'out',
          contractId: 'a',
          path: ['direction'],
          value,
        }),
      );
      expectRejected(doc3, 'invalid_path', (draft) =>
        setContractValue(draft, graph, {
          edgeId: 'web',
          contractId: 'w',
          path: ['message'],
          value,
        }),
      );
      expectRejected(doc3, 'invalid_path', (draft) =>
        setContractValue(draft, graph, {
          edgeId: 'web',
          contractId: 'w',
          path: ['message', 'direction'],
          value,
        }),
      );
    }

    const set3 = run(doc3, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'out',
        contractId: 'a',
        path: ['direction'],
        value: 'backward',
      }),
    );

    expect(list(set3, 'out')[0]!['direction']).toBe('backward');
  });

  it('the form of a contract and the id are never written; "form" deeper in a contract is a key like any other', () => {
    for (const value of ['async', '', undefined, 'http']) {
      expectRejected(doc, 'invalid_path', (draft) => set(['form'], value, draft));
      expectRejected(doc, 'invalid_path', (draft) => set(['id'], value, draft));
      expectRejected(doc, 'invalid_path', (draft) =>
        set(['body', { id: 'f1' }, 'id'], value, draft),
      );
    }

    const deeper = run(doc, (draft) => set(['body', { id: 'f1' }, 'form'], 'x', draft));

    expect((list(deeper, 'web')[0]!['body'] as { form?: string }[])[0]!.form).toBe('x');
  });

  it('removing a key that is not there is not a change', () => {
    const [next, patches] = produceWithPatches(doc, (draft) => set(['example'], '', draft));

    expect(patches).toEqual([]);
    expect(next).toBe(doc);
    const [, deep] = produceWithPatches(doc, (draft) => set(['responsibility', 'from'], '', draft));

    expect(deep).toEqual([]);
  });

  it('a part by id and by index; the value of a part', () => {
    const next = run(doc, (draft) => set(['body', { id: 'f2' }, 'name'], 'renamed', draft));

    expect((list(next, 'web')[0]!['body'] as { name: string }[])[1]!.name).toBe('renamed');
    const byIndex = run(doc, (draft) => set(['body', 0, 'description'], 'x', draft));

    expect((list(byIndex, 'web')[0]!['body'] as { description: string }[])[0]!.description).toBe(
      'x',
    );
    const isRequired = true;

    const deep = run(doc, (draft) =>
      set(['responses', { id: 'r1' }, 'headers', { id: 'h1' }, 'required'], isRequired, draft),
    );

    expect(JSON.stringify(deep)).toContain('"required":true');
  });

  it('removes a key of a part and of a nested part, exactly reversible', () => {
    run(doc, (draft) => set(['responses', { id: 'r1' }, 'status'], '', draft));
    run(doc, (draft) =>
      set(['responses', { id: 'r1' }, 'headers', { id: 'h1' }, 'name'], '', draft),
    );
  });

  it('creates the object on the way when it does not exist yet', () => {
    const next = run(doc, (draft) => set(['responsibility', 'from'], 'sends', draft));

    expect(list(next, 'web')[0]!['responsibility']).toEqual({ from: 'sends' });
    const grpc = docOf({
      web: [{ id: 'g', form: 'grpc', service: 's', method: 'm', call: 'unary' }],
    });
    const next2 = run(grpc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'web',
        contractId: 'g',
        path: ['request', 'message'],
        value: 'Req',
      }),
    );

    expect(list(next2, 'web')[0]!['request']).toEqual({ message: 'Req' });
  });

  it('sets an object or a list as a value, copied', () => {
    const value = [createField('n1')];
    const next = run(doc, (draft) => set(['query'], value, draft));

    expect(list(next, 'web')[0]!['query']).toEqual(value);
    expect(list(next, 'web')[0]!['query']).not.toBe(value);
  });

  it('rejects a path that does not lead anywhere before writing', () => {
    expectRejected(doc, 'invalid_path', (draft) => set([], 'x', draft));
    expectRejected(doc, 'invalid_path', (draft) => set([0], 'x', draft));
    expectRejected(doc, 'invalid_path', (draft) => set([{ id: 'f1' }], 'x', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['id'], 'other', draft));
    expectRejected(doc, 'invalid_path', (draft) =>
      set(['body', { id: 'f1' }, 'id'], 'other', draft),
    );
    expectRejected(doc, 'invalid_path', (draft) => set(['__proto__', 'x'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['constructor'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['title', 'x'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['body', 'x'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['body', 5, 'name'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['body', 1.5, 'name'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['title', 0], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['nothing', 0, 'x'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['body', 0, 'name', 'x'], 'v', draft));
  });

  it('rejects a part that is not there, a contract that is not there, an edge that is not there', () => {
    expectRejected(doc, 'part_not_found', (draft) =>
      set(['body', { id: 'zz' }, 'name'], 'v', draft),
    );
    expectRejected(doc, 'part_not_found', (draft) =>
      set(['nothing', { id: 'zz' }, 'name'], 'v', draft),
    );
    expectRejected(doc, 'contract_not_found', (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'web',
        contractId: 'zz',
        path: ['title'],
        value: 'v',
      }),
    );
    expectRejected(doc, 'contract_not_found', (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'plain',
        contractId: 'a',
        path: ['title'],
        value: 'v',
      }),
    );
    expectRejected(doc, 'not_found', (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'ghost',
        contractId: 'a',
        path: ['title'],
        value: 'v',
      }),
    );
  });
});
