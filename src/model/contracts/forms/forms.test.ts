import { describe, expect, it } from 'vitest';
import type {
  AsyncContract,
  Contract,
  ContractField,
  DataContract,
  GenericContract,
  GrpcContract,
  HttpContract,
  WebSocketContract,
} from '@/common/types/model/contracts/contract';
import type {
  ContractFormDefinition,
  ContractCreateContext,
} from '@/common/types/model/contracts/contract-form';
import { CONTRACT_FORM_KEYS } from '@/model/contracts/keys';
import { CONTRACT_FORMS, formDefinitionOf } from './registry';

function field(id: string, name: string, extra: Partial<ContractField> = {}): ContractField {
  return {
    id,
    name,
    type: 'string',
    ...extra,
  };
}

let count = 0;

function context(type = 'http'): ContractCreateContext {
  return {
    edge: { id: 'e_1', type, from: { node: 'a' }, to: { node: 'b' } },
    queueEnd: null,
    newId: () => `c_${++count}`,
  };
}

function http(extra: Partial<HttpContract> = {}): HttpContract {
  return {
    id: 'c_h',
    form: 'http',
    method: 'POST',
    path: '/oauth/token',
    ...extra,
  };
}

function response(id: string, status: number | undefined, extra = {}) {
  return { id, status, ...extra };
}

describe('CONTRACT_FORMS', () => {
  it('has one definition per form, each under its own key', () => {
    expect(Object.keys(CONTRACT_FORMS).sort()).toEqual([...CONTRACT_FORM_KEYS].sort());

    for (const key of CONTRACT_FORM_KEYS) {
      expect(CONTRACT_FORMS[key].key).toBe(key);
    }
  });

  it.each(CONTRACT_FORM_KEYS)(
    '%s: create gives a contract its own schema accepts (FR-28)',
    (form) => {
      const definition = CONTRACT_FORMS[form] as ContractFormDefinition<Contract>;
      const created = definition.create(context(form));

      expect(created.form).toBe(form);
      expect(created.id).toMatch(/^c_\d+$/);
      expect(definition.schema.safeParse(created).success).toBe(true);
      // a new contract is empty, not broken: no warning, and the required parts are what FR-15 lists
      expect(definition.warnings(created)).toEqual([]);
      expect(definition.examples(created)).toEqual([]);
      expect(definition.flow(created).arrows).toEqual([]);
      expect(definition.outcomes(created)).toEqual({ ok: [], errors: [] });
    },
  );

  it('create: the defaults of FR-28', () => {
    const make = <Kind extends Contract>(form: Kind['form']) =>
      (CONTRACT_FORMS[form] as unknown as ContractFormDefinition<Kind>).create(context(form));

    expect(make<HttpContract>('http')).toMatchObject({ method: 'GET', path: '' });
    expect(make<GrpcContract>('grpc')).toMatchObject({ call: 'unary', service: '', method: '' });
    expect(make<WebSocketContract>('websocket').message).toEqual({
      name: '',
      direction: 'forward',
    });
    expect(make<AsyncContract>('async')).toMatchObject({ direction: 'forward', name: '' });
    expect(make<DataContract>('data')).toMatchObject({ operation: 'read', object: '' });
    expect(make<GenericContract>('generic')).toMatchObject({ operation: '' });
  });

  it('create: a new contract of a form is incomplete exactly in the required parts of FR-15', () => {
    const missing = (form: Contract['form']) => {
      const definition = CONTRACT_FORMS[form] as ContractFormDefinition<Contract>;

      return definition.missing(definition.create(context(form)));
    };

    expect(missing('http')).toEqual(['path']); // the default method GET is a value
    expect(missing('grpc')).toEqual(['service', 'method']);
    expect(missing('websocket')).toEqual(['message']);
    expect(missing('async')).toEqual(['name']);
    expect(missing('data')).toEqual(['object']); // the default operation is `read`
    expect(missing('generic')).toEqual(['operation']);
  });

  it('create: the async direction follows the arrow also on an edge with a queue end (FR-68)', () => {
    for (const queueEnd of ['from', 'to'] as const) {
      expect(CONTRACT_FORMS.async.create({ ...context('async'), queueEnd }).direction).toBe(
        'forward',
      );
    }
  });

  it('formDefOf finds the definition of a contract by its form', () => {
    for (const form of CONTRACT_FORM_KEYS) {
      const created = (CONTRACT_FORMS[form] as ContractFormDefinition<Contract>).create(
        context(form),
      );

      expect(formDefinitionOf(created).key).toBe(form);
    }
  });
});

describe('http', () => {
  const form = CONTRACT_FORMS.http;

  it('signature: method and path (FR-12); a part that is missing is left out', () => {
    expect(form.signature(http())).toBe('POST /oauth/token');
    expect(form.signature(http({ path: '' }))).toBe('POST');
    expect(form.signature(http({ method: ' ', path: '/a' }))).toBe('/a');
    expect(form.signature(http({ method: '', path: '' }))).toBe('');
  });

  it('outcomes: codes ascending, errors (>= 400) apart from the rest (FR-47, FR-48)', () => {
    const contract = http({
      responses: [
        response('r1', 401),
        response('r2', 200),
        response('r3', 400),
        response('r4', 302),
        response('r5', 100),
      ],
    });

    expect(form.outcomes(contract)).toEqual({ ok: ['100', '200', '302'], errors: ['400', '401'] });
  });

  it('outcomes: a response without a code is not an outcome; codes that repeat stay as added', () => {
    const contract = http({
      responses: [
        response('r1', undefined),
        response('r2', 500),
        response('r3', 500),
        response('r4', 200),
      ],
    });

    expect(form.outcomes(contract)).toEqual({ ok: ['200'], errors: ['500', '500'] });
    expect(form.outcomes(http())).toEqual({ ok: [], errors: [] });
  });

  it('flow, the example of Gherkin: a forward request, one backward arrow with 200, 400, 401', () => {
    const contract = http({
      responses: [response('r3', 401), response('r1', 200), response('r2', 400)],
    });

    expect(form.flow(contract)).toEqual({
      request: {
        label: 'POST /oauth/token',
        direction: 'forward',
        isDashed: false,
        isStream: false,
      },
      arrows: [
        {
          direction: 'backward',
          isStream: false,
          tags: [
            { text: '200', tone: 'success' },
            { text: '400', tone: 'danger' },
            { text: '401', tone: 'danger' },
          ],
        },
      ],
    });
  });

  it('flow: tones of ux.md 2.1 - 2xx success, 1xx and 3xx neutral, from 400 danger', () => {
    const contract = http({
      responses: [100, 199, 200, 204, 299, 300, 399, 400, 404, 500, 599].map((status) =>
        response(`r${status}`, status),
      ),
    });
    const tones = Object.fromEntries(
      form.flow(contract).arrows[0]!.tags.map((tag) => [tag.text, tag.tone]),
    );

    expect(tones).toEqual({
      '100': 'neutral',
      '199': 'neutral',
      '200': 'success',
      '204': 'success',
      '299': 'success',
      '300': 'neutral',
      '399': 'neutral',
      '400': 'danger',
      '404': 'danger',
      '500': 'danger',
      '599': 'danger',
    });
  });

  it('flow: the full list of tags, however many (the view cuts it)', () => {
    const contract = http({
      responses: Array.from({ length: 11 }, (_, i) => response(`r${i}`, 200 + i)),
    });

    expect(form.flow(contract).arrows[0]!.tags).toHaveLength(11);
  });

  it('flow: no arrow without codes', () => {
    expect(form.flow(http()).arrows).toEqual([]);
    expect(form.flow(http({ responses: [response('r', undefined)] })).arrows).toEqual([]);
  });

  it('missing: method and path, blank counts as empty (FR-15, FR-35)', () => {
    expect(form.missing(http())).toEqual([]);
    expect(form.missing(http({ method: '', path: '  ' }))).toEqual(['method', 'path']);
  });

  it('warnings: a path without a leading slash (FR-43); an empty path is "not filled", not a warning', () => {
    expect(form.warnings(http({ path: 'oauth' }))).toEqual([
      { code: 'path_no_slash', path: ['path'] },
    ]);
    expect(form.warnings(http({ path: '/oauth' }))).toEqual([]);
    expect(form.warnings(http({ path: '' }))).toEqual([]);
  });

  it('warnings: a path parameter that the block does not describe, once per name (FR-45)', () => {
    const contract = http({ path: '/o/{id}/i/{item}/{id}', pathParams: [field('p1', 'id')] });

    expect(form.warnings(contract)).toEqual([
      { code: 'path_param_undeclared', path: ['path'], params: { name: 'item' } },
    ]);
  });

  it('warnings: a blank parameter name in braces is not a parameter to declare', () => {
    expect(form.warnings(http({ path: '/o/{ }/{}/{  }' }))).toEqual([]);
    expect(form.warnings(http({ path: '/o/{ id }' })).map((warning) => warning.params)).toEqual([
      { name: 'id' },
    ]);
  });

  it('warnings: status out of 100..599 or not whole (FR-46), repeated status on every response', () => {
    const contract = http({
      responses: [
        response('r1', 99),
        response('r2', 600),
        response('r3', 200.5),
        response('r4', 200),
        response('r5', 200),
      ],
    });

    expect(form.warnings(contract)).toEqual([
      { code: 'status_range', path: ['responses', { id: 'r1' }, 'status'], params: { status: 99 } },
      {
        code: 'status_range',
        path: ['responses', { id: 'r2' }, 'status'],
        params: { status: 600 },
      },
      {
        code: 'status_range',
        path: ['responses', { id: 'r3' }, 'status'],
        params: { status: 200.5 },
      },
      {
        code: 'duplicate_status',
        path: ['responses', { id: 'r4' }, 'status'],
        params: { status: 200 },
      },
      {
        code: 'duplicate_status',
        path: ['responses', { id: 'r5' }, 'status'],
        params: { status: 200 },
      },
    ]);
    expect(form.warnings(http({ responses: [response('r', 100), response('s', 599)] }))).toEqual(
      [],
    );
  });

  it('warnings: repeated and empty field names in every block, by the id of the field (FR-39)', () => {
    const contract = http({
      query: [field('q1', 'page'), field('q2', ' page '), field('q3', 'Page')],
      body: [field('b1', '')],
      responses: [response('r1', 200, { body: [field('x1', 'a'), field('x2', 'a')] })],
    });

    expect(form.warnings(contract)).toEqual([
      { code: 'duplicate_field', path: ['query', { id: 'q1' }, 'name'], params: { name: 'page' } },
      { code: 'duplicate_field', path: ['query', { id: 'q2' }, 'name'], params: { name: 'page' } },
      { code: 'field_no_name', path: ['body', { id: 'b1' }, 'name'] },
      {
        code: 'duplicate_field',
        path: ['responses', { id: 'r1' }, 'body', { id: 'x1' }, 'name'],
        params: { name: 'a' },
      },
      {
        code: 'duplicate_field',
        path: ['responses', { id: 'r1' }, 'body', { id: 'x2' }, 'name'],
        params: { name: 'a' },
      },
    ]);
  });

  it('examples: the request example and those of responses; blank ones are not examples', () => {
    const contract = http({
      example: '{"a":1}',
      responses: [response('r1', 200, { example: ' ' }), response('r2', 400, { example: 'x' })],
    });

    expect(form.examples(contract)).toEqual(['{"a":1}', 'x']);
  });
});

describe('grpc', () => {
  const form = CONTRACT_FORMS.grpc;
  const grpc = (extra: Partial<GrpcContract> = {}): GrpcContract => ({
    id: 'c_g',
    form: 'grpc',
    service: 'AuthService',
    method: 'Login',
    call: 'unary',
    ...extra,
  });
  const error = (id: string, status: string) => ({ id, status });

  it('signature: Service.Method, also with a package in the service (FR-49)', () => {
    expect(form.signature(grpc())).toBe('AuthService.Login');
    expect(form.signature(grpc({ service: 'auth.v1.AuthService' }))).toBe(
      'auth.v1.AuthService.Login',
    );
    expect(form.signature(grpc({ service: '' }))).toBe('Login');
  });

  it('outcomes: the name of the response, statuses in the order of their codes', () => {
    const contract = grpc({
      response: { message: 'LoginReply' },
      errors: [error('e1', 'UNAUTHENTICATED'), error('e2', 'NOT_FOUND'), error('e3', 'CANCELLED')],
    });

    expect(form.outcomes(contract)).toEqual({
      ok: ['LoginReply'],
      errors: ['CANCELLED', 'NOT_FOUND', 'UNAUTHENTICATED'],
    });
    expect(form.outcomes(grpc())).toEqual({ ok: [], errors: [] });
  });

  it('outcomes: a status of a newer version goes after the known ones, in the order added', () => {
    const contract = grpc({
      errors: [error('e1', 'Z_NEW'), error('e2', 'ABORTED'), error('e3', 'A_NEW')],
    });

    expect(form.outcomes(contract).errors).toEqual(['ABORTED', 'Z_NEW', 'A_NEW']);
  });

  it('flow: Method(Request) forward, one backward arrow - the reply is success, statuses danger', () => {
    const contract = grpc({
      request: { message: 'LoginRequest' },
      response: { message: 'LoginReply' },
      errors: [error('e1', 'UNAUTHENTICATED')],
    });

    expect(form.flow(contract)).toEqual({
      request: {
        label: 'Login(LoginRequest)',
        direction: 'forward',
        isDashed: false,
        isStream: false,
      },
      arrows: [
        {
          direction: 'backward',
          isStream: false,
          tags: [
            { text: 'LoginReply', tone: 'success' },
            { text: 'UNAUTHENTICATED', tone: 'danger' },
          ],
        },
      ],
    });
  });

  it.each([
    ['unary', false, false],
    ['server-streaming', false, true],
    ['client-streaming', true, false],
    ['bidi-streaming', true, true],
  ])('flow: %s marks the stream on the side that sends it (FR-52)', (call, onRequest, onReply) => {
    const flow = form.flow(grpc({ call, response: { message: 'R' } }));

    expect(flow.request.isStream).toBe(onRequest);
    expect(flow.arrows[0]!.isStream).toBe(onReply);
  });

  it.each([
    ['server-streaming', 'AuthService.Login · server-streaming'],
    ['client-streaming', 'AuthService.Login · client-streaming'],
    ['bidi-streaming', 'AuthService.Login · bidi-streaming'],
    ['unary', 'AuthService.Login'],
    ['', 'AuthService.Login'],
  ])(
    'signature: the call kind %j follows Service.Method unless it is unary (FR-12)',
    (call, signature) => {
      expect(form.signature(grpc({ call }))).toBe(signature);
    },
  );

  it('signature: a call kind alone is not a signature ("Новый контракт" stays)', () => {
    expect(form.signature(grpc({ service: '', method: '', call: 'bidi-streaming' }))).toBe('');
  });

  it.each([
    ['server-streaming', 'backward'],
    ['bidi-streaming', 'backward'],
  ])(
    'flow: %s without a response name and statuses keeps the stream arrow (FR-52)',
    (call, dir) => {
      const flow = form.flow(grpc({ call }));

      expect(flow.arrows).toEqual([{ direction: dir, isStream: true, tags: [] }]);
    },
  );

  it.each(['unary', 'client-streaming'])(
    'flow: %s without a response name and statuses has no outcome arrow',
    (call) => {
      expect(form.flow(grpc({ call })).arrows).toEqual([]);
    },
  );

  it('flow: a method without a request name has empty brackets; without a method, no label', () => {
    expect(form.flow(grpc()).request.label).toBe('Login()');
    expect(form.flow(grpc({ method: '' })).request.label).toBe('');
  });

  it('missing: service and method', () => {
    expect(form.missing(grpc())).toEqual([]);
    expect(form.missing(grpc({ service: '', method: '' }))).toEqual(['service', 'method']);
  });

  it('warnings: a status that repeats (FR-51); repeated field names in metadata, request, response', () => {
    const contract = grpc({
      errors: [error('e1', 'NOT_FOUND'), error('e2', 'NOT_FOUND'), error('e3', 'ABORTED')],
      metadata: [field('m1', 'k'), field('m2', 'k')],
      request: { fields: [field('r1', '')] },
    });

    expect(form.warnings(contract)).toEqual([
      {
        code: 'duplicate_status',
        path: ['errors', { id: 'e1' }, 'status'],
        params: { status: 'NOT_FOUND' },
      },
      {
        code: 'duplicate_status',
        path: ['errors', { id: 'e2' }, 'status'],
        params: { status: 'NOT_FOUND' },
      },
      { code: 'duplicate_field', path: ['metadata', { id: 'm1' }, 'name'], params: { name: 'k' } },
      { code: 'duplicate_field', path: ['metadata', { id: 'm2' }, 'name'], params: { name: 'k' } },
      { code: 'field_no_name', path: ['request', 'fields', { id: 'r1' }, 'name'] },
    ]);
  });

  it('examples: of the request and of the response', () => {
    expect(form.examples(grpc({ request: { example: 'a' }, response: { example: 'b' } }))).toEqual([
      'a',
      'b',
    ]);
  });
});

describe('websocket', () => {
  const form = CONTRACT_FORMS.websocket;
  const webSocket = (extra: Partial<WebSocketContract> = {}): WebSocketContract => ({
    id: 'c_w',
    form: 'websocket',
    message: { name: 'chat.send', direction: 'forward' },
    ...extra,
  });

  it('signature: the name of the initial message', () => {
    expect(form.signature(webSocket())).toBe('chat.send');
    expect(form.signature(webSocket({ message: { name: '', direction: 'forward' } }))).toBe('');
  });

  it('outcomes: the replies by name as added, the error codes ascending', () => {
    const contract = webSocket({
      replies: [
        { id: 'r1', name: 'ack', direction: 'backward' },
        { id: 'r2', name: 'event', direction: 'backward' },
      ],
      errors: [
        { id: 'e1', code: '4403' },
        { id: 'e2', code: '4401' },
        { id: 'e3', code: 'error' },
        { id: 'e4' },
      ],
    });

    expect(form.outcomes(contract)).toEqual({
      ok: ['ack', 'event'],
      errors: ['4401', '4403', 'error'],
    });
  });

  it('flow: the initial message goes by its direction, replies by theirs, errors against the message', () => {
    const contract = webSocket({
      replies: [
        { id: 'r1', name: 'ack', direction: 'backward' },
        { id: 'r2', name: 'event', direction: 'backward' },
        { id: 'r3', name: 'ping', direction: 'forward' },
      ],
      errors: [{ id: 'e1', code: '4401' }],
    });

    expect(form.flow(contract)).toEqual({
      request: { label: 'chat.send', direction: 'forward', isDashed: false, isStream: false },
      arrows: [
        { direction: 'forward', isStream: false, tags: [{ text: 'ping', tone: 'success' }] },
        {
          direction: 'backward',
          isStream: false,
          tags: [
            { text: 'ack', tone: 'success' },
            { text: 'event', tone: 'success' },
            { text: '4401', tone: 'danger' },
          ],
        },
      ],
    });
  });

  it('flow: the arrow of the direction of the initial message comes first, the other one after it', () => {
    const replies = [
      { id: 'r1', name: 'a', direction: 'forward' as const },
      { id: 'r2', name: 'b', direction: 'backward' as const },
    ];
    const errors = [{ id: 'e1', code: 'x' }];
    const forward = form.flow(
      webSocket({ message: { name: 'm', direction: 'forward' }, replies, errors }),
    );

    expect(forward.arrows.map((arrow) => arrow.direction)).toEqual(['forward', 'backward']);
    const back = form.flow(
      webSocket({ message: { name: 'm', direction: 'backward' }, replies, errors }),
    );

    expect(back.arrows.map((arrow) => arrow.direction)).toEqual(['backward', 'forward']);
    expect(back.arrows[0]!.tags.map((tag) => tag.text)).toEqual(['b']);
    expect(back.arrows[1]!.tags.map((tag) => tag.text)).toEqual(['a', 'x']);
  });

  it('flow: a message against the arrow turns the error arrow around; at most three arrows with the request', () => {
    const contract = webSocket({
      message: { name: 'm', direction: 'backward' },
      replies: [
        { id: 'r1', name: 'a', direction: 'forward' },
        { id: 'r2', name: 'b', direction: 'backward' },
      ],
      errors: [{ id: 'e1', code: 'x' }],
    });
    const flow = form.flow(contract);

    expect(flow.request.direction).toBe('backward');
    expect(flow.arrows.map((arrow) => arrow.direction).sort()).toEqual(['backward', 'forward']);
    expect(
      flow.arrows.find((arrow) => arrow.direction === 'forward')!.tags.map((tag) => tag.text),
    ).toEqual(['a', 'x']);
    expect(1 + flow.arrows.length).toBeLessThanOrEqual(3);
  });

  it('flow: no arrows without replies and errors', () => {
    expect(form.flow(webSocket()).arrows).toEqual([]);
  });

  it('missing: the initial message needs a name', () => {
    expect(form.missing(webSocket())).toEqual([]);
    expect(form.missing(webSocket({ message: { name: ' ', direction: 'forward' } }))).toEqual([
      'message',
    ]);
  });

  it('warnings: field names of the message and of every reply, examples of all of them', () => {
    const contract = webSocket({
      message: {
        name: 'm',
        direction: 'forward',
        fields: [field('f1', 'a'), field('f2', 'a')],
        example: '1',
      },
      replies: [
        { id: 'r1', name: 'x', direction: 'backward', fields: [field('g1', '')], example: '2' },
      ],
    });

    expect(form.warnings(contract).map((warning) => warning.code)).toEqual([
      'duplicate_field',
      'duplicate_field',
      'field_no_name',
    ]);
    expect(form.warnings(contract)[2]!.path).toEqual([
      'replies',
      { id: 'r1' },
      'fields',
      { id: 'g1' },
      'name',
    ]);
    expect(form.examples(contract)).toEqual(['1', '2']);
  });
});

describe('async', () => {
  const form = CONTRACT_FORMS.async;
  const message = (extra: Partial<AsyncContract> = {}): AsyncContract => ({
    id: 'c_a',
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    ...extra,
  });

  it('signature: Name @ channel; without a channel the name alone (FR-12)', () => {
    expect(form.signature(message())).toBe('OrderCreated @ orders');
    expect(form.signature(message({ channel: undefined }))).toBe('OrderCreated');
    expect(form.signature(message({ channel: '  ' }))).toBe('OrderCreated');
    expect(form.signature(message({ name: '' }))).toBe('@ orders');
  });

  it('has no outcomes and no outcome arrows, even with processing errors (4.2)', () => {
    const contract = message({ errors: [{ id: 'e1', code: 'DLQ' }] });

    expect(form.outcomes(contract)).toEqual({ ok: [], errors: [] });
    expect(form.flow(contract).arrows).toEqual([]);
  });

  it('flow: one dashed request by the direction of the message', () => {
    expect(form.flow(message()).request).toEqual({
      label: 'OrderCreated @ orders',
      direction: 'forward',
      isDashed: true,
      isStream: false,
    });
    expect(form.flow(message({ direction: 'backward' })).request.direction).toBe('backward');
  });

  it('missing: the name; warnings: field names in headers and payload; examples: the example', () => {
    expect(form.missing(message({ name: '' }))).toEqual(['name']);
    expect(form.missing(message({ channel: '' }))).toEqual([]);
    expect(
      form
        .warnings(message({ payload: [field('p1', 'a'), field('p2', 'a')] }))
        .map((warning) => warning.path),
    ).toEqual([
      ['payload', { id: 'p1' }, 'name'],
      ['payload', { id: 'p2' }, 'name'],
    ]);
    expect(form.examples(message({ example: '{}' }))).toEqual(['{}']);
  });
});

describe('data', () => {
  const form = CONTRACT_FORMS.data;
  const data = (extra: Partial<DataContract> = {}): DataContract => ({
    id: 'c_d',
    form: 'data',
    operation: 'read',
    object: 'orders',
    ...extra,
  });

  it('signature: the operation and the object (FR-12)', () => {
    expect(form.signature(data())).toBe('read orders');
    expect(form.signature(data({ operation: 'upsert', object: 'session:{userId}' }))).toBe(
      'upsert session:{userId}',
    );
    expect(form.signature(data({ object: '' }))).toBe('read');
  });

  it('flow and outcomes: the result by field names is success, error codes ascending are danger', () => {
    const contract = data({
      result: [field('r1', 'id'), field('r2', 'status')],
      errors: [
        { id: 'e1', code: 'unique_violation' },
        { id: 'e2', code: 'not_found' },
      ],
    });

    expect(form.outcomes(contract)).toEqual({
      ok: ['id', 'status'],
      errors: ['not_found', 'unique_violation'],
    });
    expect(form.flow(contract)).toEqual({
      request: { label: 'read orders', direction: 'forward', isDashed: false, isStream: false },
      arrows: [
        {
          direction: 'backward',
          isStream: false,
          tags: [
            { text: 'id', tone: 'success' },
            { text: 'not_found', tone: 'danger' },
            { text: 'unique_violation', tone: 'danger' },
          ],
        },
      ],
    });
  });

  it('flow: one success tag, the first non-blank result field; the rest is for the detail', () => {
    const contract = data({
      result: [field('r0', ' '), field('r1', 'Order'), field('r2', 'total')],
    });

    expect(form.flow(contract).arrows[0]!.tags).toEqual([{ text: 'Order', tone: 'success' }]);
    expect(form.flow(data({ result: [field('r0', '')] })).arrows).toEqual([]);
  });

  it('missing: the operation and the object; warnings: condition, data, result blocks; examples', () => {
    expect(form.missing(data({ operation: '', object: ' ' }))).toEqual(['operation', 'object']);
    const contract = data({
      condition: [field('c1', 'id'), field('c2', 'id')],
      data: [field('d1', '')],
    });

    expect(form.warnings(contract).map((warning) => [warning.code, warning.path[0]])).toEqual([
      ['duplicate_field', 'condition'],
      ['duplicate_field', 'condition'],
      ['field_no_name', 'data'],
    ]);
    expect(form.examples(data({ example: '{"a":1}', consistency: 'x' }))).toEqual(['{"a":1}']);
  });
});

describe('generic', () => {
  const form = CONTRACT_FORMS.generic;
  const genericContract = (extra: Partial<GenericContract> = {}): GenericContract => ({
    id: 'c_x',
    form: 'generic',
    operation: 'UploadStatement',
    ...extra,
  });

  it('signature, outcomes and flow: the operation, the output fields, the error codes', () => {
    const contract = genericContract({
      output: [field('o1', 'receiptId')],
      errors: [{ id: 'e1', code: 'E_AUTH' }],
    });

    expect(form.signature(contract)).toBe('UploadStatement');
    expect(form.outcomes(contract)).toEqual({ ok: ['receiptId'], errors: ['E_AUTH'] });
    expect(form.flow(contract)).toEqual({
      request: { label: 'UploadStatement', direction: 'forward', isDashed: false, isStream: false },
      arrows: [
        {
          direction: 'backward',
          isStream: false,
          tags: [
            { text: 'receiptId', tone: 'success' },
            { text: 'E_AUTH', tone: 'danger' },
          ],
        },
      ],
    });
  });

  it('flow: one success tag, the first output field; errors are not pushed out by the other fields', () => {
    const contract = genericContract({
      output: [field('o1', 'receiptId'), field('o2', 'total'), field('o3', 'date')],
      errors: [{ id: 'e1', code: 'E_AUTH' }],
    });

    expect(form.flow(contract).arrows[0]!.tags).toEqual([
      { text: 'receiptId', tone: 'success' },
      { text: 'E_AUTH', tone: 'danger' },
    ]);
    expect(form.outcomes(contract).ok).toEqual(['receiptId', 'total', 'date']);
  });

  it('missing: the operation; warnings: input and output; examples: both examples', () => {
    expect(form.missing(genericContract({ operation: '' }))).toEqual(['operation']);
    expect(
      form
        .warnings(
          genericContract({
            input: [field('i1', 'a'), field('i2', 'a')],
            output: [field('o1', ' ')],
          }),
        )
        .map((warning) => warning.code),
    ).toEqual(['duplicate_field', 'duplicate_field', 'field_no_name']);
    expect(form.examples(genericContract({ inputExample: 'a', outputExample: 'b' }))).toEqual([
      'a',
      'b',
    ]);
  });
});

describe('what every form promises about flow (ux.md 2.2)', () => {
  it.each(CONTRACT_FORM_KEYS)(
    '%s: at most one arrow per direction and three with the request',
    (form) => {
      const definition = CONTRACT_FORMS[form] as ContractFormDefinition<Contract>;
      const rich: Record<string, Contract> = {
        http: http({ responses: [response('r', 200), response('s', 404)] }),
        grpc: {
          id: 'g',
          form: 'grpc',
          service: 's',
          method: 'm',
          call: 'bidi-streaming',
          response: { message: 'R' },
          errors: [{ id: 'e', status: 'ABORTED' }],
        },
        websocket: {
          id: 'w',
          form: 'websocket',
          message: { name: 'm', direction: 'forward' },
          replies: [
            { id: 'a', name: 'a', direction: 'backward' },
            { id: 'b', name: 'b', direction: 'forward' },
            { id: 'c', name: 'c', direction: 'backward' },
          ],
          errors: [{ id: 'e', code: '1' }],
        },
        async: {
          id: 'a',
          form: 'async',
          name: 'n',
          direction: 'forward',
          errors: [{ id: 'e', code: '1' }],
        },
        data: {
          id: 'd',
          form: 'data',
          operation: 'read',
          object: 'o',
          result: [field('r', 'x')],
          errors: [{ id: 'e', code: 'y' }],
        },
        generic: {
          id: 'x',
          form: 'generic',
          operation: 'op',
          output: [field('o', 'x')],
          errors: [{ id: 'e', code: 'y' }],
        },
      };
      const { arrows } = definition.flow(rich[form]!);
      const dirs = arrows.map((arrow) => arrow.direction);

      expect(new Set(dirs).size).toBe(dirs.length);
      expect(1 + arrows.length).toBeLessThanOrEqual(3);

      for (const arrow of arrows) {
        expect(arrow.tags.length > 0 || arrow.isStream).toBe(true);
      }
    },
  );
});

describe('warnings of parts with a repeated id (SSD-802)', () => {
  const twin = (left: string, right: string) => [field('p', left), field('p', right)];
  const paths = (contract: Contract) =>
    (CONTRACT_FORMS[contract.form] as ContractFormDefinition<Contract>)
      .warnings(contract)
      .map((warning) => [warning.code, warning.path]);
  const first = { id: 'p' };

  it('a field: the first one is named by the id, the second by its place', () => {
    expect(paths(http({ body: twin('a', ' ') }))).toEqual([['field_no_name', ['body', 1, 'name']]]);
    expect(paths(http({ body: twin('a', 'a') }))).toEqual([
      ['duplicate_field', ['body', first, 'name']],
      ['duplicate_field', ['body', 1, 'name']],
    ]);
  });

  it('a response of HTTP: its code and its blocks of fields', () => {
    const contract = http({
      responses: [response('p', 200), response('p', 99, { body: [field('f', ' ')] })],
    });

    expect(paths(contract)).toEqual([
      ['status_range', ['responses', 1, 'status']],
      ['field_no_name', ['responses', 1, 'body', { id: 'f' }, 'name']],
    ]);
  });

  it('an error of gRPC and a reply of WebSocket', () => {
    const grpc: GrpcContract = {
      id: 'c_g',
      form: 'grpc',
      service: 's',
      method: 'm',
      call: 'unary',
      errors: [
        { id: 'p', status: 'INTERNAL' },
        { id: 'p', status: 'INTERNAL' },
      ],
    };

    expect(paths(grpc)).toEqual([
      ['duplicate_status', ['errors', first, 'status']],
      ['duplicate_status', ['errors', 1, 'status']],
    ]);
    const reply = (fields: ContractField[]) => ({
      id: 'p',
      name: 'r',
      direction: 'forward' as const,
      fields,
    });
    const webSocket: WebSocketContract = {
      id: 'c_w',
      form: 'websocket',
      message: { name: 'm', direction: 'forward' },
      replies: [reply([]), reply([field('f', ' ')])],
    };

    expect(paths(webSocket)).toEqual([
      ['field_no_name', ['replies', 1, 'fields', { id: 'f' }, 'name']],
    ]);
  });
});
