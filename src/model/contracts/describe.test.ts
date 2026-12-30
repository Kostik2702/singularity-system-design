import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeContract } from './describe';
import { readContract } from './read';

function describeRaw(raw: unknown, edgeType = 'http') {
  return describeContract(readContract(raw), edgeType);
}

function http(extra: Record<string, unknown> = {}) {
  return {
    id: 'c_1',
    form: 'http',
    method: 'POST',
    path: '/oauth/token',
    ...extra,
  };
}

function response(status: number, extra = {}) {
  return { id: `r_${status}`, status, ...extra };
}

describe('describeContract: a row of the table of FR-12', () => {
  it('HTTP: method and path, codes ascending - the successful apart from errors', () => {
    const description = describeRaw(
      http({ title: 'Выдача токена', responses: [response(401), response(200), response(400)] }),
    );

    expect(description.title).toBe('Выдача токена');
    expect(description.signature).toBe('POST /oauth/token');
    expect(description.outcomes).toEqual({ ok: ['200'], errors: ['400', '401'] });
    expect(description.flow).not.toBeNull();
  });

  it('gRPC: Service.Method, the name of the response, the statuses of errors', () => {
    const description = describeRaw(
      {
        id: 'c',
        form: 'grpc',
        service: 'AuthService',
        method: 'Login',
        call: 'server-streaming',
        response: { message: 'LoginReply' },
        errors: [{ id: 'e', status: 'UNAUTHENTICATED' }],
      },
      'grpc',
    );

    expect(description.signature).toBe('AuthService.Login · server-streaming');
    expect(description.title).toBe('AuthService.Login · server-streaming');
    expect(description.outcomes).toEqual({ ok: ['LoginReply'], errors: ['UNAUTHENTICATED'] });
    expect(description.flow!.arrows[0]!.isStream).toBe(true);
  });

  it.each(['server-streaming', 'bidi-streaming'])(
    'gRPC: %s without a response name and statuses keeps the stream arrow and the call kind (FR-12, FR-52)',
    (call) => {
      const description = describeRaw(
        { id: 'c', form: 'grpc', service: 'feed.v1.Feed', method: 'Watch', call },
        'grpc',
      );

      expect(description.signature).toBe(`feed.v1.Feed.Watch · ${call}`);
      expect(description.flow!.arrows).toEqual([
        { direction: 'backward', isStream: true, tags: [] },
      ]);
    },
  );

  it('WebSocket: the first message with its direction and the replies', () => {
    const description = describeRaw(
      {
        id: 'c',
        form: 'websocket',
        message: { name: 'chat.send', direction: 'backward' },
        replies: [{ id: 'r', name: 'ack', direction: 'forward' }],
      },
      'websocket',
    );

    expect(description.signature).toBe('chat.send');
    expect(description.flow!.request.direction).toBe('backward');
    expect(description.outcomes.ok).toEqual(['ack']);
  });

  it('Async: the name and the channel, no outcomes', () => {
    const description = describeRaw(
      { id: 'c', form: 'async', name: 'OrderCreated', channel: 'orders', direction: 'forward' },
      'async',
    );

    expect(description.signature).toBe('OrderCreated @ orders');
    expect(description.outcomes).toEqual({ ok: [], errors: [] });
    expect(description.flow!.arrows).toEqual([]);
  });

  it('Data: the operation and the object, then the result', () => {
    const description = describeRaw(
      {
        id: 'c',
        form: 'data',
        operation: 'create',
        object: 'orders',
        result: [{ id: 'f', name: 'id', type: 'string' }],
      },
      'data',
    );

    expect(description.signature).toBe('create orders');
    expect(description.outcomes.ok).toEqual(['id']);
  });

  it('Generic: the name of the operation, the output and the error codes', () => {
    const description = describeRaw(
      {
        id: 'c',
        form: 'generic',
        operation: 'UploadStatement',
        output: [{ id: 'f', name: 'receiptId', type: 'string' }],
        errors: [{ id: 'e', code: 'E_AUTH' }],
      },
      'generic',
    );

    expect(description.signature).toBe('UploadStatement');
    expect(description.outcomes).toEqual({ ok: ['receiptId'], errors: ['E_AUTH'] });
  });
});

describe('describeContract: the title (FR-15, 4.2)', () => {
  it('is the name when there is one', () => {
    expect(describeRaw(http({ title: 'Name' })).title).toBe('Name');
  });

  it('is the signature when there is no name', () => {
    expect(describeRaw(http()).title).toBe('POST /oauth/token');
    expect(describeRaw(http({ title: '   ' })).title).toBe('POST /oauth/token');
  });

  it('is null when there is neither a name nor a signature ("Новый контракт")', () => {
    expect(describeRaw(http({ method: '', path: '' })).title).toBeNull();
    expect(describeRaw({ id: 'c', form: 'generic', operation: '' }, 'generic').title).toBeNull();
  });
});

describe('describeContract: flags', () => {
  it('incomplete: set by an empty required part and tells which (FR-15)', () => {
    const empty = describeRaw(http({ path: '' }));

    expect(empty.flags.isIncomplete).toBe(true);
    expect(empty.missing).toEqual(['path']);
    const full = describeRaw(http());

    expect(full.flags.isIncomplete).toBe(false);
    expect(full.missing).toEqual([]);
  });

  it('exampleNotJson: any example that does not parse; text that is not JSON does not stop anything (FR-16, FR-29)', () => {
    expect(describeRaw(http({ example: '{"a": 1}' })).flags.hasBrokenExample).toBe(false);
    expect(describeRaw(http({ example: 'login=a&password=b' })).flags.hasBrokenExample).toBe(true);
    expect(describeRaw(http({ example: '{"a": 1,}' })).flags.hasBrokenExample).toBe(true);
    expect(
      describeRaw(http({ responses: [response(200, { example: '[1, 2' })] })).flags
        .hasBrokenExample,
    ).toBe(true);
    // JSON scalars are JSON; an empty or blank example is not an example
    expect(describeRaw(http({ example: '42' })).flags.hasBrokenExample).toBe(false);
    expect(describeRaw(http({ example: 'null' })).flags.hasBrokenExample).toBe(false);
    expect(describeRaw(http({ example: '' })).flags.hasBrokenExample).toBe(false);
    expect(describeRaw(http({ example: '  \n ' })).flags.hasBrokenExample).toBe(false);
  });

  it('exampleNotJson: looks at the examples of every part of every form', () => {
    const bad = 'not json';

    expect(
      describeRaw(
        {
          id: 'c',
          form: 'grpc',
          service: 'S',
          method: 'M',
          call: 'unary',
          response: { example: bad },
        },
        'grpc',
      ).flags.hasBrokenExample,
    ).toBe(true);
    expect(
      describeRaw({ id: 'c', form: 'generic', operation: 'o', outputExample: bad }, 'generic').flags
        .hasBrokenExample,
    ).toBe(true);
    expect(
      describeRaw(
        { id: 'c', form: 'websocket', message: { name: 'm', direction: 'forward', example: bad } },
        'websocket',
      ).flags.hasBrokenExample,
    ).toBe(true);
  });

  it('formMismatch: the form against the type of the edge (FR-91); an unknown edge type means generic', () => {
    expect(describeRaw(http(), 'http').flags.hasFormMismatch).toBe(false);
    expect(describeRaw(http(), 'grpc').flags.hasFormMismatch).toBe(true);
    expect(describeRaw(http(), 'soap').flags.hasFormMismatch).toBe(true);
    const generic = { id: 'c', form: 'generic', operation: 'op' };

    expect(describeRaw(generic, 'soap').flags.hasFormMismatch).toBe(false);
    expect(describeRaw(generic, 'http').flags.hasFormMismatch).toBe(true);
  });

  it('formMismatch goes away when the type comes back (a derived mark, nothing stored)', () => {
    const read = readContract(http());

    expect(describeContract(read, 'grpc').flags.hasFormMismatch).toBe(true);
    expect(describeContract(read, 'http').flags.hasFormMismatch).toBe(false);
  });

  it('unknownForm is false for a known form', () => {
    expect(describeRaw(http()).flags.isUnknownForm).toBe(false);
  });
});

describe('describeContract: a contract that cannot be read (FR-95)', () => {
  const UNKNOWN_FORMS = [
    ['an unknown form', { id: 'c', form: 'graphql', title: 'Заказы', x: 1 }, 'graphql', 'Заказы'],
    ['a damaged one', http({ method: 3, title: 'Сломан' }), 'http', 'Сломан'],
    ['one without a name', { id: 'c', form: 'graphql' }, 'graphql', null],
  ];

  for (const [name, raw, signature, title] of UNKNOWN_FORMS) {
    it(`${name}: no flow, flagged, no opinion about the rest`, () => {
      const description = describeRaw(raw);

      expect(description.flow).toBeNull();
      expect(description.title).toBe(title);
      expect(description.signature).toBe(signature);
      expect(description.flags).toEqual({
        isIncomplete: false,
        hasFormMismatch: false,
        hasBrokenExample: false,
        isUnknownForm: true,
      });
      expect(description.outcomes).toEqual({ ok: [], errors: [] });
      expect(description.missing).toEqual([]);
      expect(description.warnings).toEqual([]);
    });
  }

  it('a duplicate id is read-only as well', () => {
    const description = describeContract(
      { isKnown: false, raw: http(), reason: 'duplicate_id' },
      'http',
    );

    expect(description.flags.isUnknownForm).toBe(true);
    expect(description.flow).toBeNull();
  });

  it('does not stumble over what is not an object', () => {
    for (const raw of [null, 'x', 5, []]) {
      const description = describeContract({ isKnown: false, raw, reason: 'invalid' }, 'http');

      expect(description.title).toBeNull();
      expect(description.signature).toBe('');
      expect(description.flags.isUnknownForm).toBe(true);
    }
  });
});

describe('describeContract: warnings', () => {
  it('carries the warnings of the form, none for a clean contract', () => {
    expect(describeRaw(http()).warnings).toEqual([]);
    expect(describeRaw(http({ path: 'oauth' })).warnings).toEqual([
      { code: 'path_no_slash', path: ['path'] },
    ]);
  });

  it('does not change what it is given and gives the same answer twice', () => {
    const read = readContract(http({ responses: [response(401), response(200)] }));
    const before = JSON.stringify(read);

    expect(describeContract(read, 'http')).toEqual(describeContract(read, 'http'));
    expect(JSON.stringify(read)).toBe(before);
  });
});

describe('describeContract: the verdict on a long example is kept (NFR-06)', () => {
  afterEach(() => vi.restoreAllMocks());

  const long = (seed: number) =>
    JSON.stringify({ n: seed, rows: Array.from({ length: 600 }, (_, i) => i) });
  const parsesOf = (spy: { mock: { calls: unknown[][] } }, text: string) =>
    spy.mock.calls.filter(([arg]) => arg === text).length;

  it('an unchanged long example is parsed once, the answer is the same every time', () => {
    const text = long(1);

    expect(text.length).toBeGreaterThan(1024);
    const spy = vi.spyOn(JSON, 'parse');
    const first = describeRaw(http({ example: text }));
    const again = describeRaw(http({ example: text }));
    const equalCopy = describeRaw(http({ example: `${text}`.slice(0) }));

    expect(parsesOf(spy, text)).toBe(1);
    expect(first.flags.hasBrokenExample).toBe(false);
    expect(again).toEqual(first);
    expect(equalCopy).toEqual(first);
  });

  it('a changed example is parsed again and its own verdict shows', () => {
    const text = long(2);
    const broken = `${text.slice(0, -1)},`;
    const spy = vi.spyOn(JSON, 'parse');

    expect(describeRaw(http({ example: text })).flags.hasBrokenExample).toBe(false);
    expect(describeRaw(http({ example: broken })).flags.hasBrokenExample).toBe(true);
    expect(describeRaw(http({ example: broken })).flags.hasBrokenExample).toBe(true);
    expect(describeRaw(http({ example: text })).flags.hasBrokenExample).toBe(false);
    expect(parsesOf(spy, text)).toBe(1);
    expect(parsesOf(spy, broken)).toBe(1);
  });

  it('a short example is always parsed afresh; the oldest long verdict leaves after sixteen others', () => {
    const spy = vi.spyOn(JSON, 'parse');

    describeRaw(http({ example: '{"a": 1}' }));
    describeRaw(http({ example: '{"a": 1}' }));
    expect(parsesOf(spy, '{"a": 1}')).toBe(2);

    const first = long(100);

    describeRaw(http({ example: first }));

    for (let i = 101; i <= 116; i += 1) {
      describeRaw(http({ example: long(i) }));
    }

    describeRaw(http({ example: first }));
    expect(parsesOf(spy, first)).toBe(2);
  });
});
