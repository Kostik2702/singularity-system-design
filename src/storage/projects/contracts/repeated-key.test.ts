import { describe, expect, it } from 'vitest';
import type {
  ContractsToSave,
  ContractsWriteOptions,
} from '@/common/types/storage/projects/contracts/contracts';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { learnedBase, readBase } from '@/storage/testing/contracts-base';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { loadContracts, saveContracts } from './contracts';
import {
  SCHEMAS,
  STAMP,
  setup,
  docOf,
  textOf,
  put,
  names,
  withSchemas,
  onDiskToo,
} from './testing/room';

const COPY = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

/** `textOf(doc)` with an entry of `e_1` before the one of the document: the last one stays. */
function repeatedOf(doc: ContractsFile): string {
  return textOf(doc).replace('"e_1":', '"e_1": [{ "id": "lost", "form": "generic" }],\n    "e_1":');
}

/** A window that read the file of its schema: `text` of the document it knows. */
async function opened(text: (doc: ContractsFile) => string = repeatedOf) {
  const fixture = await setup();
  const { storage, project, schema, contractsPath } = fixture;
  const read = docOf(schema.id);
  const lying = text(read);

  await put(storage, contractsPath, lying);
  const base = await readBase(storage, project, schema.id);

  storage.log.length = 0;

  return { ...fixture, base, read, lying, edit: docOf(schema.id, { e_2: [] }) };
}

type Opened = Awaited<ReturnType<typeof opened>>;

function save(
  made: Opened,
  changed: Partial<ContractsToSave> = {},
  options?: ContractsWriteOptions,
) {
  return saveContracts(
    { adapter: made.storage, project: made.project },
    { schemaId: made.schema.id, doc: made.edit, base: made.base, ...changed },
    { ...clockAt(LATER_DAY), ...options },
  );
}

async function copies({ storage }: Opened) {
  return (await names(storage)).filter((name) => name.endsWith('.bak.json'));
}

function onDisk(made: Opened) {
  return made.storage.readText(made.contractsPath);
}

function calls({ storage, contractsPath }: Opened) {
  return storage.log.filter((call) => call.path === contractsPath).map((call) => call.op);
}

describe('the load of a file that says a key twice', () => {
  it('gives the last entry and no mark: the first write reads the file', async () => {
    const made = await opened();

    const loaded = unwrap(
      await loadContracts({ adapter: made.storage, project: made.project }, made.schema.id, {
        shouldAskMark: true,
      }),
    );

    expect(loaded).toEqual({ kind: 'ours', doc: made.read, mark: null });
    expect(await onDisk(made)).toBe(made.lying);
  });

  it('a file with no repeat keeps its mark', async () => {
    const made = await opened(textOf);

    expect(made.base).toMatchObject({ mark: expect.any(String) });
  });
});

describe('a write over a file that says a key twice', () => {
  it('copies the file byte for byte and names the repeat; the next write copies nothing', async () => {
    const made = await opened();

    const first = await save(made);
    const value = unwrap(first);
    const second = unwrap(await save(made, { base: learnedBase(first), doc: made.read }));

    expect(value).toMatchObject({ aside: COPY, hasRepeatedKey: true });
    expect(await made.storage.readText(COPY)).toBe(made.lying);
    expect(await onDisk(made)).toBe(textOf(made.read));
    expect(second.aside).toBeNull();
    expect(await copies(made)).toHaveLength(1);
  });

  it('a file put there after the read, equal to what the window knows: copied too', async () => {
    const made = await opened(textOf);

    await put(made.storage, made.contractsPath, repeatedOf(made.read));
    const value = unwrap(await save(made));

    expect(value).toMatchObject({ aside: COPY, hasRepeatedKey: true });
    expect(await made.storage.readText(COPY)).toBe(repeatedOf(made.read));
  });

  it('with contracts of an edge the schema never had: the repeat is the reason told', async () => {
    const made = await opened(textOf);
    const theirs = docOf(made.schema.id, { gone: [{ id: 'c_9', form: 'generic' }] });

    await put(made.storage, made.contractsPath, repeatedOf(theirs));
    const value = unwrap(await save(made, {}, { known: new Set(['e_1', 'e_2']) }));

    expect(value.hasRepeatedKey).toBe(true);
    expect(value.hasDropped).toBeUndefined();
    expect(await copies(made)).toHaveLength(1);
  });

  it('a copy that fails: the file stays, and the next write reads it and copies', async () => {
    const made = await opened(textOf);

    await put(made.storage, made.contractsPath, repeatedOf(made.read));
    made.storage.failOn('writeBytes');
    const refused = await save(made);
    const kept = await onDisk(made);
    const value = unwrap(await save(made, { base: learnedBase(refused) }));

    expect(refused.ok).toBe(false);
    expect(kept).toBe(repeatedOf(made.read));
    expect(value).toMatchObject({ aside: COPY, hasRepeatedKey: true });
  });
});

describe('a window with nothing to write over a file that says a key twice', () => {
  it.each([
    ['the sheet only is to be kept', { shouldKeep: true }],
    ['no edit and the same content', { isUntouched: true }],
  ] as const)('%s: left, not taken for known, copied at the next edit', async (_, flags) => {
    const made = await opened();

    const left = await save(made, { ...flags, doc: made.read });
    const kept = await onDisk(made);
    const copied = await copies(made);

    made.storage.log.length = 0;
    const value = unwrap(await save(made, { base: learnedBase(left) }));

    expect({ kept, copied, aside: unwrap(left).aside }).toEqual({
      kept: made.lying,
      copied: [],
      aside: null,
    });
    expect(calls(made)).toContain('readBytes');
    expect(value).toMatchObject({ aside: COPY, hasRepeatedKey: true });
  });

  it('a mark known before the repeat is forgotten when the file is left', async () => {
    const made = await opened(textOf);

    await put(made.storage, made.contractsPath, repeatedOf(made.read));
    const left = await save(made, { doc: made.read, isUntouched: true });

    expect(left.base).toMatchObject({ mark: null });
    expect(await copies(made)).toEqual([]);
  });

  it('no edit, another content: copied and written', async () => {
    const made = await opened();

    const value = unwrap(await save(made, { isUntouched: true }));

    expect(value).toMatchObject({ aside: COPY, hasRepeatedKey: true });
    expect(await onDisk(made)).toBe(textOf(made.edit));
  });

  it('no edit, the entry gone from project.json: copied and written', async () => {
    const made = await opened();

    await onDiskToo(made.storage, withSchemas(made.project, []));
    const value = unwrap(await save(made, { doc: made.read, isUntouched: true }));

    expect(value).toMatchObject({ aside: COPY, hasRepeatedKey: true });
    expect(await onDisk(made)).toBe(textOf(made.read));
  });
});
