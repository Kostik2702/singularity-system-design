import { describe, expect, it } from 'vitest';
import type {
  ContractsBase,
  OwnContractsBase,
} from '@/common/types/storage/projects/contracts/contracts';
import { learnedBase, readBase } from '@/storage/testing/contracts-base';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { saveContracts } from './contracts';
import { SCHEMAS, STAMP, RETRY_TIME, setup, docOf, textOf, put, names } from './testing/room';

const COPY = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

/** A window that read the file of its schema; `theirs` and `edit` differ from what it read. */
async function opened() {
  const fixture = await setup();
  const { storage, project, schema, contractsPath } = fixture;
  const read = docOf(schema.id);

  await put(storage, contractsPath, textOf(read));
  const base = await readBase(storage, project, schema.id);

  storage.log.length = 0;
  const edit = docOf(schema.id, { e_2: [] });
  const theirs = textOf(docOf(schema.id, { e_3: [{ id: 'c_3', form: 'generic' }] }));

  return { ...fixture, base, read, edit, theirs };
}

type Opened = Awaited<ReturnType<typeof opened>>;

function save(made: Opened, base: ContractsBase = made.base, doc = made.edit) {
  return saveContracts(
    { adapter: made.storage, project: made.project },
    { schemaId: made.schema.id, doc, base },
    clockAt(LATER_DAY),
  );
}

function calls({ storage, contractsPath }: Opened) {
  return storage.log.filter((call) => call.path === contractsPath).map((call) => call.op);
}

async function copies({ storage }: Opened) {
  return (await names(storage)).filter((name) => name.endsWith('.bak.json'));
}

/** Runs `act` on the file before the call number `call` of `fileMark` on it answers. */
function beforeMark(made: Opened, call: number, act: () => Promise<void>) {
  const real = made.storage.fileMark.bind(made.storage);
  let seen = 0;

  made.storage.fileMark = async (path) => {
    if (path === made.contractsPath && ++seen === call) {
      await act();
    }

    return real(path);
  };
}

describe('the mark before a write of the contracts', () => {
  it('the same mark: written with no read, the mark asked right before and after', async () => {
    const made = await opened();

    unwrap(await save(made));

    expect(calls(made)).toEqual(['fileMark', 'writeText', 'fileMark']);
  });

  it.each([
    ['no method', (made: Opened) => Object.assign(made.storage, { fileMark: undefined })],
    ['null', (made: Opened) => made.storage.setFileMark(made.contractsPath, null)],
    ['a throw', (made: Opened) => made.storage.failOn('fileMark', { times: Infinity })],
  ])('%s: the file is read, and its known content is written over', async (_, apply) => {
    const made = await opened();

    apply(made);
    const value = unwrap(await save(made));

    expect(value.aside).toBeNull();
    expect(await made.storage.readText(made.contractsPath)).toBe(textOf(made.edit));
  });

  it.each([
    ['no method', (made: Opened) => Object.assign(made.storage, { fileMark: undefined })],
    ['null', (made: Opened) => made.storage.setFileMark(made.contractsPath, null)],
  ])('%s: a content of another program is copied', async (_, apply) => {
    const made = await opened();

    await put(made.storage, made.contractsPath, made.theirs);
    apply(made);
    const value = unwrap(await save(made));

    expect(value).toMatchObject({ aside: COPY, isChanged: true });
    expect(await made.storage.readText(COPY)).toBe(made.theirs);
  });
});

describe('a content the window knows, whatever its mark', () => {
  it.each([
    ['its very text', (made: Opened) => textOf(made.read)],
    ['other spaces and a BOM', (made: Opened) => `\uFEFF${JSON.stringify(made.read)}`],
    [
      'an empty list of an edge not in the schema',
      (made: Opened) => textOf(docOf(made.schema.id, { gone: [] })),
    ],
    ['the very document to write', (made: Opened) => textOf(made.edit)],
  ])('%s: no copy', async (_, text) => {
    const made = await opened();

    await put(made.storage, made.contractsPath, text(made));
    const value = unwrap(
      await saveContracts(
        { adapter: made.storage, project: made.project },
        { schemaId: made.schema.id, doc: made.edit, base: made.base },
        { known: new Set(['e_1', 'e_2']), ...clockAt(LATER_DAY) },
      ),
    );

    expect(value.aside).toBeNull();
    expect(await copies(made)).toEqual([]);
  });

  it('the document of an unconfirmed write: no copy', async () => {
    const made = await opened();
    const attempted = docOf(made.schema.id, { e_4: [] });

    await put(made.storage, made.contractsPath, textOf(attempted));
    const value = unwrap(await save(made, { ...made.base, attempted }));

    expect(value.aside).toBeNull();
  });

  it('a key the app does not know: copied as changed', async () => {
    const made = await opened();
    const theirs = JSON.stringify({ ...made.read, mine: 1 });

    await put(made.storage, made.contractsPath, theirs);
    const value = unwrap(await save(made));

    expect(value).toMatchObject({ aside: COPY, isChanged: true });
    expect(await made.storage.readText(COPY)).toBe(theirs);
  });
});

describe('a file the window does not know', () => {
  it.each([
    [
      'does not parse and says it is this schema',
      (id: string) => `{"formatVersion":1,"schemaId":"${id}","edges":5}`,
      {
        isChanged: true,
      },
    ],
    ['does not parse and says nothing', () => '<<<<<<< HEAD', { other: 'unknown' }],
  ])('a file that %s', async (_, text, marks) => {
    const made = await opened();

    await put(made.storage, made.contractsPath, text(made.schema.id));
    const value = unwrap(await save(made));

    expect({ isChanged: value.isChanged, other: value.other }).toEqual(marks);
  });

  it('cannot be read: an error of reading, nothing written, nothing learnt', async () => {
    const made = await opened();

    await put(made.storage, made.contractsPath, made.theirs);
    made.storage.failOn('readBytes', { match: made.contractsPath });
    const result = await save(made);

    expect(result).toMatchObject({ ok: false, error: { code: 'io', isReading: true } });
    expect(result).not.toHaveProperty('base');
    expect(await made.storage.readText(made.contractsPath)).toBe(made.theirs);
  });

  it('a window with no edits leaves its own equal file, and learns nothing of it', async () => {
    const made = await opened();

    const result = await saveContracts(
      { adapter: made.storage, project: made.project },
      { schemaId: made.schema.id, doc: made.read, base: { kind: 'absent' }, isUntouched: true },
    );

    expect(result).toMatchObject({ ok: true, value: { aside: null } });
    expect(result).not.toHaveProperty('base');
    expect(calls(made)).toEqual(['fileMark', 'readBytes']);
  });
});

describe('the file changes while it is read and copied', () => {
  it('other bytes: one more round and a second copy, the last one is named', async () => {
    const made = await opened();
    const later = textOf(docOf(made.schema.id, { e_5: [{ id: 'c_5', form: 'generic' }] }));

    await put(made.storage, made.contractsPath, made.theirs);
    beforeMark(made, 2, () => put(made.storage, made.contractsPath, later));
    const value = unwrap(await save(made));

    expect(value.aside).toBe(`${SCHEMAS}/orders.contracts.${STAMP}-2.bak.json`);
    expect(await made.storage.readText(value.aside ?? '')).toBe(later);
    expect(await made.storage.readText(COPY)).toBe(made.theirs);
    expect(calls(made).filter((op) => op === 'readBytes')).toHaveLength(2);
  });

  it('the same bytes under another mark: one copy, and its file is not read', async () => {
    const made = await opened();

    await put(made.storage, made.contractsPath, made.theirs);
    beforeMark(made, 2, () => put(made.storage, made.contractsPath, made.theirs));
    const value = unwrap(await save(made));

    expect(value.aside).toBe(COPY);
    expect(await copies(made)).toHaveLength(1);
    expect(made.storage.log.filter((call) => call.path === COPY).map((call) => call.op)).toEqual([
      'writeBytes',
    ]);
  });

  it('the second round refused: the refusal names the copy of the first', async () => {
    const made = await opened();
    const newer = '{"formatVersion":2,"schemaId":"x","edges":{}}';

    await put(made.storage, made.contractsPath, made.theirs);
    beforeMark(made, 2, () => put(made.storage, made.contractsPath, newer));
    const result = await save(made);

    expect(result).toMatchObject({ error: { code: 'newer_version' }, aside: COPY });
    expect(await made.storage.readText(made.contractsPath)).toBe(newer);
  });

  it('a mark that is new at every ask: two reads at most, and the write passes', async () => {
    const made = await opened();
    let ask = 0;

    made.storage.fileMark = () => Promise.resolve(`mark ${++ask}`);
    unwrap(await save(made));

    expect(calls(made).filter((op) => op === 'readBytes')).toHaveLength(2);
    expect(await made.storage.readText(made.contractsPath)).toBe(textOf(made.edit));
  });
});

describe('a file the window saw contracts of other edges in', () => {
  const sawDropped = (made: Opened): ContractsBase => ({
    ...(made.base as OwnContractsBase),
    hasDropped: true,
  });

  it('the mark gone by the second ask: a newer version is refused, its copy stays', async () => {
    const made = await opened();
    const newer = '{"formatVersion":2,"schemaId":"x","edges":{}}';

    await put(made.storage, made.contractsPath, newer);
    const mark = await made.storage.inner.fileMark(made.contractsPath);
    const base = { ...sawDropped(made), mark } as ContractsBase;
    let ask = 0;

    made.storage.fileMark = () => Promise.resolve(++ask === 1 ? mark : null);
    const result = await save(made, base);

    expect(result).toMatchObject({ error: { code: 'newer_version' }, aside: COPY });
    expect(await made.storage.readText(made.contractsPath)).toBe(newer);
  });

  it('a repeat after a failed write takes the copy already there', async () => {
    const made = await opened();

    made.storage.failOn('writeText', { match: made.contractsPath });
    const failed = await save(made, sawDropped(made));
    const value = unwrap(
      await saveContracts(
        { adapter: made.storage, project: made.project },
        { schemaId: made.schema.id, doc: made.edit, base: learnedBase(failed) },
        { now: () => new Date(RETRY_TIME), reuseAside: COPY },
      ),
    );

    expect(value).toMatchObject({ aside: COPY, hasDropped: true });
    expect(await copies(made)).toHaveLength(1);
  });
});

describe('a write that landed and answered with an error', () => {
  /** The first write of the contracts lands and fails, the second does not land. */
  async function twiceFailed() {
    const made = await opened();
    const real = made.storage.writeText.bind(made.storage);
    let writes = 0;

    made.storage.writeText = async (path, text) => {
      if (path !== made.contractsPath) {
        return real(path, text);
      }

      writes += 1;

      if (writes === 1) {
        await real(path, text);
      }

      if (writes <= 2) {
        throw new Error('no answer');
      }

      return real(path, text);
    };

    const first = await save(made);
    const second = await save(made, learnedBase(first), docOf(made.schema.id, { e_6: [] }));

    return { made, first, second };
  }

  it('its document is kept as tried, then as confirmed once the next write reads it', async () => {
    const { made, first, second } = await twiceFailed();

    expect(first.base).toEqual({ ...made.base, attempted: made.edit });
    expect(second.base).toMatchObject({
      doc: made.edit,
      attempted: docOf(made.schema.id, { e_6: [] }),
    });
  });

  it('the third write copies nothing', async () => {
    const { made, second } = await twiceFailed();

    const value = unwrap(await save(made, learnedBase(second), docOf(made.schema.id, { e_7: [] })));

    expect(value.aside).toBeNull();
    expect(await copies(made)).toEqual([]);
  });
});

describe('a read content the window does not know', () => {
  const newerText = '{"formatVersion":2,"schemaId":"x","edges":{}}';

  /** As the session does: an answer without a base leaves the one it had. */
  function keptAfter({ base }: { base?: ContractsBase }, had: ContractsBase) {
    return base ?? had;
  }

  /** `theirs` lands between the write of the window and its ask for the mark; the next save reads and keeps it. */
  async function seenAndKept(theirsOf: (made: Opened) => string) {
    const made = await opened();
    const theirs = theirsOf(made);

    beforeMark(made, 2, () => put(made.storage, made.contractsPath, theirs));
    const first = await save(made);
    const second = await saveContracts(
      { adapter: made.storage, project: made.project },
      { schemaId: made.schema.id, doc: made.edit, base: learnedBase(first), shouldKeep: true },
      clockAt(LATER_DAY),
    );

    return { made, theirs, kept: keptAfter(second, learnedBase(first)) };
  }

  it('refused as newer: the base loses the mark, and the next write is refused again', async () => {
    const { made, theirs, kept } = await seenAndKept(() => newerText);

    const third = await save(made, kept);

    expect(await made.storage.readText(made.contractsPath)).toBe(theirs);
    expect({ kept, third }).toMatchObject({
      kept: { mark: null, doc: made.edit },
      third: { ok: false, error: { code: 'newer_version' } },
    });
  });

  it('left as it is: the next write reads it and copies it', async () => {
    const { made, theirs, kept } = await seenAndKept((made) => made.theirs);

    const third = unwrap(await save(made, kept));

    expect(await copies(made)).toHaveLength(1);
    expect(await made.storage.readText(third.aside ?? '')).toBe(theirs);
    expect(kept).toMatchObject({ mark: null });
  });

  /** The file has the very mark the window remembers; the mark is unknown once, and the copy fails. */
  async function copyRefused(extra: Partial<OwnContractsBase>) {
    const made = await opened();

    await put(made.storage, made.contractsPath, made.theirs);
    const mark = await made.storage.inner.fileMark(made.contractsPath);
    const base = { ...(made.base as OwnContractsBase), ...extra, mark };

    made.storage.failOn('fileMark');
    made.storage.failOn('writeBytes');
    const failed = await save(made, base);

    return { made, base, failed };
  }

  it('the copy fails: the base loses the mark and nothing else', async () => {
    const { base, failed } = await copyRefused({ hasDropped: true, attempted: docOf('other') });

    expect(failed.ok).toBe(false);
    expect(failed.base).toEqual({ ...base, mark: null });
  });

  it('the copy fails: the next write copies the file before it writes', async () => {
    const { made, base, failed } = await copyRefused({});

    const value = unwrap(await save(made, keptAfter(failed, base)));

    expect(await copies(made)).toHaveLength(1);
    expect(await made.storage.readText(value.aside ?? '')).toBe(made.theirs);
  });

  it('refused after the unparsed copy of other edges: the next write is refused too', async () => {
    const made = await opened();

    await put(made.storage, made.contractsPath, newerText);
    const mark = await made.storage.inner.fileMark(made.contractsPath);
    const base: ContractsBase = { ...(made.base as OwnContractsBase), hasDropped: true, mark };
    let ask = 0;

    made.storage.fileMark = () => Promise.resolve(++ask === 2 ? null : mark);
    const refused = await save(made, base);
    const kept = keptAfter(refused, base);
    const next = await save(made, kept);

    expect(await made.storage.readText(made.contractsPath)).toBe(newerText);
    expect({ kept, next }).toMatchObject({
      kept: { mark: null, hasDropped: true },
      next: { ok: false, error: { code: 'newer_version' } },
    });
  });
});
