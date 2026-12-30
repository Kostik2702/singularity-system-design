import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import {
  parseContractsFile,
  parseSchemaFile,
  serializeContracts,
  serializeContractsSliced,
  serializeSchema,
} from './index';

// Expected texts are written by hand from docs/contracts/architecture.md 3.2.3 and 3.2.4: 2-space indent, LF,
// trailing newline, edge ids in code-unit order, known keys of a contract by its form's tuple, unknown ones after.

function docOf(
  edges: Record<string, unknown[]>,
  extra: Record<string, unknown> = {},
): ContractsFile {
  return { formatVersion: 1, schemaId: 'sch_1', edges, ...extra } as ContractsFile;
}

describe('serializeSchema with the contracts index (FR-95)', () => {
  // The text the 0.1.0 serializer (commit 13c748f) writes for this input; produced by running that code, not by hand.
  const INPUT = JSON.stringify({
    formatVersion: 1,
    id: 'sch_ref',
    kind: 'architecture',
    name: 'Ref',
    nodes: [
      { id: 'n_a', type: 'service', name: 'A' },
      { id: 'n_b', type: 'database', name: 'B' },
    ],
    edges: [
      {
        id: 'e_1',
        type: 'http',
        from: { node: 'n_a' },
        to: { node: 'n_b' },
        name: 'Query',
        props: { k: 1 },
        weight: 1.5,
        contractCount: 3,
        z_style: 'dashed',
      },
      { id: 'e_2', type: 'http', from: { node: 'n_b' }, to: { node: 'n_a' } },
    ],
    layout: { nodes: { n_a: { x: 0, y: 0 }, n_b: { x: 200, y: 0 } }, edges: {} },
  });

  const BYTES_OF_0_1_0 = String.raw`{
  "formatVersion": 1,
  "id": "sch_ref",
  "kind": "architecture",
  "name": "Ref",
  "nodes": [
    {
      "id": "n_a",
      "type": "service",
      "name": "A"
    },
    {
      "id": "n_b",
      "type": "database",
      "name": "B"
    }
  ],
  "edges": [
    {
      "id": "e_1",
      "type": "http",
      "from": {
        "node": "n_a"
      },
      "to": {
        "node": "n_b"
      },
      "name": "Query",
      "props": {
        "k": 1
      },
      "contractCount": 3,
      "weight": 1.5,
      "z_style": "dashed"
    },
    {
      "id": "e_2",
      "type": "http",
      "from": {
        "node": "n_b"
      },
      "to": {
        "node": "n_a"
      }
    }
  ],
  "layout": {
    "nodes": {
      "n_a": {
        "x": 0,
        "y": 0
      },
      "n_b": {
        "x": 200,
        "y": 0
      }
    },
    "edges": {}
  }
}
`;

  it('writes a schema with the index byte for byte as 0.1.0 does', () => {
    const parsed = parseSchemaFile(INPUT);

    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }

    expect(serializeSchema(parsed.data)).toBe(BYTES_OF_0_1_0);
  });

  it('a file written by 0.1.0 is read and written again unchanged', () => {
    const parsed = parseSchemaFile(BYTES_OF_0_1_0);

    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }

    expect(serializeSchema(parsed.data)).toBe(BYTES_OF_0_1_0);
  });

  it('an edge without the index gets no key, a bad index is dropped on read', () => {
    const parsed = parseSchemaFile(INPUT.replace('"contractCount":3', '"contractCount":0'));

    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }

    expect(serializeSchema(parsed.data)).not.toContain('contractCount');
  });
});

describe('serializeContracts', () => {
  const EXAMPLE = docOf(
    {
      e_b: [
        {
          extra: 1,
          responses: [
            { body: [{ name: 'token', id: 'p_9', type: 'string' }], status: 200, id: 'r_1' },
          ],
          body: [{ type: 'string', name: 'login', id: 'p_1', required: true }],
          path: '/oauth/token',
          method: 'POST',
          title: 'Выдача токена',
          form: 'http',
          id: 'c_1',
        },
      ],
      e_a: [
        {
          responsibility: { to: 'billing', from: 'orders' },
          errors: [{ description: 'нет места', code: 'FULL', id: 'k_1' }],
          output: [{ name: 'x', id: 'p_2', type: 'any' }],
          operation: 'reserve',
          form: 'generic',
          id: 'c_2',
        },
      ],
    },
    { zeta: true, alpha: [1] },
  );

  const EXAMPLE_TEXT = `{
  "formatVersion": 1,
  "schemaId": "sch_1",
  "edges": {
    "e_a": [
      {
        "id": "c_2",
        "form": "generic",
        "responsibility": {
          "from": "orders",
          "to": "billing"
        },
        "operation": "reserve",
        "output": [
          {
            "id": "p_2",
            "name": "x",
            "type": "any"
          }
        ],
        "errors": [
          {
            "id": "k_1",
            "code": "FULL",
            "description": "нет места"
          }
        ]
      }
    ],
    "e_b": [
      {
        "id": "c_1",
        "form": "http",
        "title": "Выдача токена",
        "method": "POST",
        "path": "/oauth/token",
        "body": [
          {
            "id": "p_1",
            "name": "login",
            "type": "string",
            "required": true
          }
        ],
        "responses": [
          {
            "id": "r_1",
            "status": 200,
            "body": [
              {
                "id": "p_9",
                "name": "token",
                "type": "string"
              }
            ]
          }
        ],
        "extra": 1
      }
    ]
  },
  "alpha": [
    1
  ],
  "zeta": true
}
`;

  it('writes the canonical text: edges by id, keys by the form tuples, unknown keys after the known', () => {
    expect(serializeContracts(EXAMPLE)).toBe(EXAMPLE_TEXT);
  });

  it('is deterministic and reads back into the same text', () => {
    expect(serializeContracts(EXAMPLE)).toBe(serializeContracts(EXAMPLE));
    const read = parseContractsFile(EXAMPLE_TEXT);

    if (!read.ok) {
      throw new Error(JSON.stringify(read.errors));
    }

    expect(serializeContracts(read.data)).toBe(EXAMPLE_TEXT);
  });

  it('does not depend on the order the edges were put into the document', () => {
    const forward = docOf({ e_a: [{ id: 'c_1' }], e_b: [{ id: 'c_2' }], '10': [], '9': [] });
    const backward = docOf({ '9': [], '10': [], e_b: [{ id: 'c_2' }], e_a: [{ id: 'c_1' }] });

    expect(serializeContracts(forward)).toBe(serializeContracts(backward));
    // Code units, not numbers: "10" before "9"
    const keys = [...serializeContracts(forward).matchAll(/^ {4}"([^"]+)":/gm)].map(
      (match) => match[1],
    );

    expect(keys).toEqual(['10', '9', 'e_a', 'e_b']);
  });

  it('writes the empty file the "Start over" and the first write make', () => {
    expect(serializeContracts(docOf({}))).toBe(
      '{\n  "formatVersion": 1,\n  "schemaId": "sch_1",\n  "edges": {}\n}\n',
    );
  });

  // JSON.parse lists keys in the order they were written (none of these is integer-like)
  const keysOf = (contract: unknown): string[] => {
    const back = JSON.parse(serializeContracts(docOf({ e_1: [contract] }))) as ContractsFile;

    return Object.keys((back.edges.e_1 as object[])[0]!);
  };

  it.each([
    [
      'grpc',
      {
        errors: [],
        request: {},
        call: 'unary',
        form: 'grpc',
        id: 'c',
        method: 'm',
        service: 's',
        metadata: [],
      },
      ['id', 'form', 'service', 'method', 'call', 'metadata', 'request', 'errors'],
    ],
    [
      'websocket',
      { replies: [], message: {}, id: 'c', form: 'websocket', path: '/' },
      ['id', 'form', 'path', 'message', 'replies'],
    ],
    [
      'async',
      { errors: [], payload: [], name: 'n', form: 'async', id: 'c', direction: 'forward' },
      ['id', 'form', 'name', 'direction', 'payload', 'errors'],
    ],
    [
      'data',
      {
        consistency: 'c',
        result: [],
        data: [],
        object: 'o',
        operation: 'read',
        form: 'data',
        id: 'c',
      },
      ['id', 'form', 'operation', 'object', 'data', 'result', 'consistency'],
    ],
    [
      'http',
      {
        responses: [],
        example: 'e',
        body: [],
        contentType: 't',
        headers: [],
        query: [],
        pathParams: [],
        path: '/',
        method: 'GET',
        form: 'http',
        id: 'c',
      },
      [
        'id',
        'form',
        'method',
        'path',
        'pathParams',
        'query',
        'headers',
        'contentType',
        'body',
        'example',
        'responses',
      ],
    ],
  ])('%s: the keys come in the order of the form tuple', (_form, contract, order) => {
    expect(keysOf(contract)).toEqual(order);
  });

  it('writes the nested parts of gRPC and WebSocket by their tuples', () => {
    const back = JSON.parse(
      serializeContracts(
        docOf({
          e_1: [
            {
              id: 'c',
              form: 'grpc',
              request: { example: 'e', fields: [{ type: 't', name: 'n', id: 'p' }], message: 'M' },
              errors: [{ description: 'd', status: 'ABORTED', id: 'k' }],
            },
            {
              id: 'd',
              form: 'websocket',
              message: { example: 'e', fields: [], direction: 'forward', name: 'm' },
              replies: [{ when: 'w', fields: [], direction: 'backward', name: 'n', id: 'r' }],
            },
          ],
        }),
      ),
    ) as ContractsFile;
    const [grpc, webSocket] = back.edges.e_1 as unknown as [
      { request: object; errors: object[] },
      { message: object; replies: object[] },
    ];

    expect(Object.keys(grpc.request)).toEqual(['message', 'fields', 'example']);
    expect(Object.keys(grpc.errors[0]!)).toEqual(['id', 'status', 'description']);
    expect(Object.keys(webSocket.message)).toEqual(['name', 'direction', 'fields', 'example']);
    expect(Object.keys(webSocket.replies[0]!)).toEqual([
      'id',
      'name',
      'direction',
      'when',
      'fields',
    ]);
  });

  it('keeps a contract of an unknown form, a damaged part and a non-object as they came (FR-95)', () => {
    const doc = docOf({
      e_1: [
        { zz: 1, form: 'future', id: 'c_1', aa: { y: 1, x: 2 } },
        [1, 2],
        'text',
        null,
        { id: 'c_2', form: 'http', body: 'not a list', responses: [['a'], 5] },
        { id: 'c_3', form: 'http', body: [[1, 2], { name: 'n', id: 'p', type: 'string' }] },
      ],
    });
    const text = serializeContracts(doc);
    const back = JSON.parse(text) as ContractsFile;

    // Equal as data: nothing dropped, arrays stay arrays
    expect(back).toEqual(JSON.parse(JSON.stringify(doc)));
    expect(back.edges.e_1![1]).toEqual([1, 2]);
    // Unknown form: keys by code units
    expect(text.indexOf('"aa"')).toBeLessThan(text.indexOf('"form"'));
    expect(text.indexOf('"form"')).toBeLessThan(text.indexOf('"id"'));
    expect(text.indexOf('"id"')).toBeLessThan(text.indexOf('"zz"'));
  });

  it('skips undefined values like JSON.stringify and writes only own keys of an object', () => {
    const text = serializeContracts(
      docOf({ e_1: [{ id: 'c_1', form: 'generic', operation: 'op', title: undefined }] }),
    );

    expect(text).not.toContain('title');
  });
});

function knownFormsText(big: string): string {
  return `{
  "formatVersion": 1,
  "schemaId": "s",
  "edges": {
    "e": [
      {
        "id": "c",
        "form": "http",
        "responsibility": {
          "from": "a",
          "future": ${big}
        },
        "method": "GET",
        "path": "/a",
        "responses": [
          {
            "id": "r",
            "status": 200,
            "future": [
              1e400
            ]
          }
        ],
        "future": -0
      },
      ${big}
    ]
  },
  "future": {
    "deep": ${big}
  }
}
`;
}

describe('numbers a JS number cannot hold are written back as they are (SSD-838)', () => {
  const textOf = (value: string) => `{
  "formatVersion": 1,
  "schemaId": "s",
  "edges": {
    "e": [
      {
        "form": "soap",
        "id": "c",
        "x": ${value}
      }
    ]
  }
}
`;
  const rewrite = (text: string): string => {
    const read = parseContractsFile(text);

    if (!read.ok) {
      throw new Error(JSON.stringify(read.errors));
    }

    return serializeContracts(read.data);
  };

  // A number whose value the app would change keeps its characters, the others are written as ever.
  it.each([
    ['12345678901234567890', '12345678901234567890'],
    ['9007199254740993', '9007199254740993'],
    ['0.1234567890123456789', '0.1234567890123456789'],
    ['1e400', '1e400'],
    ['1E400', '1E400'],
    ['-1e400', '-1e400'],
    ['1e-400', '1e-400'],
    ['-0', '-0'],
    ['-0.0', '-0.0'],
    ['4.9e-324', '4.9e-324'],
    ['1.7976931348623159e308', '1.7976931348623159e308'],
    ['0.1000000000000000055', '0.1000000000000000055'],
    ['9007199254740992', '9007199254740992'],
    ['100000000000000000000', '100000000000000000000'],
    ['5e-324', '5e-324'],
    ['1e23', '1e+23'],
    ['1.50e2', '150'],
    ['1.0', '1'],
    ['0e999999999', '0'],
    ['100000000000000000000000.0', '1e+23'],
    ['0.00000000000000000010', '1e-19'],
  ])('%s is written as %s', (from, to) => {
    expect(rewrite(textOf(from))).toBe(textOf(to));
  });

  it('a number inside a text is a text, whatever backslashes are around it', () => {
    const text = textOf(String.raw`"a \"1e400\" \\"`);

    expect(rewrite(text)).toBe(text);
    const next = textOf(`[
          "\\\\",
          1e400,
          "1e400"
        ]`);

    expect(rewrite(next)).toBe(next);
  });

  it('known forms keep them in unknown keys, in slices as in one piece', async () => {
    const big = '12345678901234567890';
    const text = knownFormsText(big);
    const read = parseContractsFile(text);

    if (!read.ok) {
      throw new Error(JSON.stringify(read.errors));
    }

    expect(serializeContracts(read.data)).toBe(text);
    expect(serializeContracts(structuredClone(read.data))).toBe(text);
    await expect(serializeContractsSliced(read.data, { sliceMs: 0 })).resolves.toBe(text);
  });

  it('the schema file marks its unknown numbers, and an object with the key is refused', () => {
    const text =
      '{"formatVersion":1,"id":"s","kind":"architecture","name":"A","nodes":' +
      '[{"id":"n","type":"service","name":"N","props":{"big":12345678901234567890}}],"edges":[],"layout":{"nodes":{},"edges":{}}}';
    const read = parseSchemaFile(text);

    if (!read.ok) {
      throw new Error(JSON.stringify(read.errors));
    }

    expect(serializeSchema(read.data)).toContain('"big": 12345678901234567890\n');
    const own = text.replace('{"big":', '{"o":{"\\u0000n":"1"},"big":');

    expect(parseSchemaFile(own)).toMatchObject({ ok: false, errors: [{ code: 'reserved_key' }] });
  });
});
