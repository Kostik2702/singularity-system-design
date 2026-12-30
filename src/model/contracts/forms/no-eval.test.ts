import { describe, expect, it } from 'vitest';

// Own file on purpose: zod caches its `new Function` probe once per process, so this must run in a process
// where no other test has parsed anything before the spy is installed (see schema/no-eval.test.ts).
describe('contracts under a strict CSP', () => {
  it('never constructs a Function while loading the forms, the file or reading a contract', async () => {
    const RealFunction = globalThis.Function;
    let calls = 0;

    globalThis.Function = new Proxy(RealFunction, {
      construct(target, args, newTarget) {
        calls += 1;

        return Reflect.construct(target, args, newTarget) as object;
      },
    });

    try {
      new globalThis.Function('');
      expect(calls).toBe(1); // Control: the spy sees a construction
      calls = 0;

      // The heavy entry point first: it must set up zod before its own schemas, with no help from the schema layer
      const forms = await import('./index');
      const light = await import('@/model/contracts/index');
      const raw = {
        id: 'c',
        form: 'http',
        method: 'GET',
        path: '/a',
        body: [{ id: 'p', name: 'a', type: 'string' }],
      };

      expect(forms.readContract(raw).isKnown).toBe(true);
      expect(
        forms.ContractDocSchema.safeParse({ formatVersion: 1, schemaId: 's', edges: { e: [raw] } })
          .success,
      ).toBe(true);
      expect(
        light.parseContractsFile({ formatVersion: 1, schemaId: 's', edges: { e: [raw] } }).ok,
      ).toBe(true);
      expect(calls).toBe(0);
    } finally {
      globalThis.Function = RealFunction;
    }
  });
});
