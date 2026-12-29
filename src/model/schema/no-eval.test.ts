import { describe, expect, it } from 'vitest';

// Own file on purpose: zod caches its `new Function` probe once per process, so this must run in a process
// where no other test has parsed anything before the spy is installed.
describe('schema parsing under a strict CSP', () => {
  it('never constructs a Function while loading schemas or parsing', async () => {
    const RealFunction = globalThis.Function;
    let calls = 0;

    globalThis.Function = new Proxy(RealFunction, {
      construct(target, args, newTarget) {
        calls += 1;

        return Reflect.construct(target, args, newTarget) as object;
      },
    });

    try {
      // control: the spy does see `new Function('')`
      new globalThis.Function('');
      expect(calls).toBe(1);
      calls = 0;

      const { parseProjectFile, parseSchemaFile } = await import('./parse');
      const schema = {
        formatVersion: 1,
        id: 'sch_a',
        kind: 'architecture',
        name: 'S',
        nodes: [{ id: 'n_a', type: 'service', name: 'A' }],
        edges: [],
        layout: { nodes: { n_a: { x: 1, y: 2 } }, edges: {} },
      };

      expect(parseSchemaFile(schema).ok).toBe(true);
      expect(parseSchemaFile({ nodes: 3 }).ok).toBe(false);
      expect(
        parseProjectFile({
          formatVersion: 1,
          id: 'prj_a',
          name: 'P',
          createdAt: 't',
          updatedAt: 't',
          schemas: [{ id: 'sch_a', file: 'a.json', name: 'S' }],
        }).ok,
      ).toBe(true);
      expect(parseProjectFile('nope').ok).toBe(false);

      expect(calls).toBe(0);
    } finally {
      globalThis.Function = RealFunction;
    }
  });
});
