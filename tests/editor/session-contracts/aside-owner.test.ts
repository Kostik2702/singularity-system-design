// Whose contracts a copy holds, said in the strip after a write and after "Start over". Beta is the schema of the
// foreign file (renamed in project.json), the open one is B; the texts are in `foreign-file-texts.ts`.
import type { TFunction } from 'i18next';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor/core/store';
import { createProjectWriteQueue } from '@/features/editor/screen/project-write-queue';
import { createSessionContracts } from '@/features/editor/screen/session-contracts';
import { i18n, initI18n, setLanguage } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { noticeText } from '@/features/editor/screen/errors';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import type { SchemaListEntry } from '@tests/e2e/shared/types';
import { nextTask } from '@/storage/testing/tasks';
import { LANGUAGES, say, type Language } from './foreign-file-texts';
import { addContract, docOf, http, createWorld, type World } from './support';
import { saveOpen, schemaPathOf, noticeOf } from './helpers';

beforeAll(async () => {
  await initI18n('en');
});

afterAll(async () => {
  await setLanguage('en');
});

interface Ids {
  alpha: string;
  beta: string;
}
const COPY = /\.contracts\.\d{8}T\d{6}Z(-\d+)?\.bak\.json$/;

function manifestPath(world: World) {
  return world.storage.join(world.project.dir, 'project.json');
}

/** `project.json` changed outside the app. */
async function editManifest(
  world: World,
  change: (schemas: SchemaListEntry[]) => SchemaListEntry[],
) {
  const manifest = JSON.parse(await world.onDisk(manifestPath(world))) as {
    schemas: SchemaListEntry[];
  };

  manifest.schemas = change(manifest.schemas);
  await world.putOutside(JSON.stringify(manifest), manifestPath(world));
}

/** B is open with no contracts on its edges; A has its new name in project.json, not in the memory of the window. */
async function setup(contracts: string | null = null) {
  const world = await createWorld({
    hasBeta: true,
    index: {},
    contracts: contracts === null ? null : () => contracts,
  });

  await editManifest(world, (all) =>
    all.map((entry) => (entry.id === world.betaId ? { ...entry, name: 'Заказы' } : entry)),
  );

  return world;
}

function ids(world: World): Ids {
  return { alpha: world.alphaId, beta: world.betaId };
}

function fileOfSchemaA(world: World) {
  return world.project.manifest.schemas
    .find((entry) => entry.id === world.betaId)!
    .file.split('/')[1]!
    .replace('.json', '.contracts.json');
}

function whole(schemaId: string, id = 'other_1') {
  return serializeContracts(docOf(schemaId, { e1: [http(id)] }));
}

function broken(schemaId: string) {
  return JSON.stringify({ schemaId, edges: 5 });
}

async function copies(world: World) {
  return (await world.names()).filter((name) => COPY.test(name)).sort();
}

async function only(world: World) {
  const names = await copies(world);

  expect(names).toHaveLength(1);

  return schemaPathOf(world, names[0]!);
}

/** The text of the strip, word for word, in the three languages. */
async function says(
  world: World,
  key: Parameters<typeof say>[0] | ((language: Language) => string),
  params: Record<string, string>,
) {
  for (const language of LANGUAGES) {
    await setLanguage(language);
    const shown = noticeText(i18n.t as TFunction, noticeOf(world)!);

    expect(shown).toBe(typeof key === 'function' ? key(language) : say(key, language, params));
  }

  await setLanguage('en');
}

// The texts of the file of this schema are not changed by the ticket: typed from the product before it
const OWN: Record<Language, (path: string) => string> = {
  ru: (filePath) =>
    `Файл контрактов появился на диске после того, как контракты были прочитаны. Он сохранён рядом как ${filePath}; записаны контракты из приложения.`,
  en: (filePath) =>
    `The contracts file appeared on disk after the contracts were read. It has been kept next to it as ${filePath}; the contracts from the app were saved.`,
  uk: (filePath) =>
    `Файл контрактів з’явився на диску після того, як контракти було прочитано. Його збережено поруч як ${filePath}; записано контракти із застосунку.`,
};

function add(world: World, id = 'n1') {
  return addContract(world, 'e1', http(id));
}

async function enter(world: World) {
  await world.open().contracts.enter();
  expect(world.phase().kind).toBe('ready');
}

async function written(world: World) {
  const doc = JSON.parse(await world.onDisk()) as {
    schemaId: string;
    edges: Record<string, { id: string }[]>;
  };

  expect(doc.schemaId).toBe(world.alphaId);

  return Object.values(doc.edges).flatMap((list) => list.map((contracts) => contracts.id));
}

describe('S-1: the strip names the schema whose contracts went to the copy', () => {
  it.each([
    'whole contracts of A appear',
    'broken contracts of A appear',
    'A is back in project.json over contracts that lay there',
    'whole contracts of A appear and project.json is gone',
  ])('%s', async (state) => {
    const isLate = state.startsWith('A is back');
    const world = await setup();
    // The returned schema is one the window has never listed; its file is schemas/a.json
    const owner = isLate ? 'sch_a' : world.betaId;
    const name = isLate ? 'a.contracts.json' : fileOfSchemaA(world);
    const text = state.startsWith('broken') ? broken(owner) : whole(owner);

    if (isLate) {
      await world.putOutside(text);
    }

    await enter(world);

    if (isLate) {
      await world.putOutside(
        serializeSchema(blankSchema({ id: owner, name: 'Заказы', nodes: [], edges: [] })),
        schemaPathOf(world, 'a.json'),
      );
      await editManifest(world, (all) => [
        ...all,
        { id: owner, name: 'Заказы', file: 'schemas/a.json' },
      ]);
    } else {
      await world.putOutside(text);
    }

    const hasNoManifest = state.endsWith('is gone');

    if (hasNoManifest) {
      await world.storage.inner.remove(manifestPath(world));
    }

    const pathA = schemaPathOf(world, name);

    await world.putOutside('A keeps this', pathA);
    add(world);
    await saveOpen(world);
    const path = await only(world);

    expect(await world.onDisk(path)).toBe(text);
    expect(await written(world)).toEqual(['n1']);
    expect(await world.onDisk(pathA)).toBe('A keeps this');
    // Without project.json the list is the one in the memory of the window, where A still has its first name
    await says(world, 'editor.screen.alerts.contractsAsideOwner', {
      owner: hasNoManifest ? 'Beta' : 'Заказы',
      path,
      file: name,
    });
  });

  it.each([
    ['an empty name: the stem of its file', '  ', 'stem'],
    ['a name that looks like a placeholder', '{{path}} $t(errors.io) <b>«x»</b>', 'same'],
    ['a name of 200 letters with a line break', `Я\n${'я'.repeat(198)}`, 'same'],
  ])('%s', async (_, name, expected) => {
    const world = await setup();

    await editManifest(world, (all) =>
      all.map((entry) => (entry.id === world.betaId ? { ...entry, name } : entry)),
    );
    await enter(world);
    await world.putOutside(whole(world.betaId));
    add(world);
    await saveOpen(world);
    const stem = fileOfSchemaA(world).replace('.contracts.json', '');

    await says(world, 'editor.screen.alerts.contractsAsideOwner', {
      owner: expected === 'stem' ? stem : name,
      path: await only(world),
      file: fileOfSchemaA(world),
    });
  });

  it('the schema of A lies in another folder: the whole path of its contracts file (G-17)', async () => {
    const world = await setup();

    await editManifest(world, (all) =>
      all.map((entry) =>
        entry.id === world.betaId ? { ...entry, file: 'schemas/sub/a.json' } : entry,
      ),
    );
    await enter(world);
    await world.putOutside(whole(world.betaId));
    add(world);
    await saveOpen(world);
    await says(world, 'editor.screen.alerts.contractsAsideOwner', {
      owner: 'Заказы',
      path: await only(world),
      file: 'schemas/sub/a.contracts.json',
    });
  });
});

describe('S-2: nobody to name, or a file of its own', () => {
  interface AsideCase {
    there: (knownIds: Ids) => string;
    kind: 'other' | 'own';
    isAtEntry: boolean;
  }

  const cases: [string, AsideCase][] = [
    [
      'contracts of a schema that is not here, at entry',
      { there: () => whole('sch_gone'), kind: 'other', isAtEntry: true },
    ],
    ['not JSON', { there: () => 'not json', kind: 'other', isAtEntry: false }],
    [
      'the schema file of A',
      {
        there: (knownIds) => JSON.stringify({ id: knownIds.beta, nodes: [] }),
        kind: 'other',
        isAtEntry: false,
      },
    ],
    [
      'an id with U+FFFD',
      {
        there: (knownIds) => `{"schemaId":"${knownIds.beta}\uFFFD","edges":{}}`,
        kind: 'other',
        isAtEntry: false,
      },
    ],
    ['the id constructor', { there: () => broken('constructor'), kind: 'other', isAtEntry: false }],
    ['the id __proto__', { there: () => broken('__proto__'), kind: 'other', isAtEntry: false }],
    ['an id that is a number', { there: () => '{"schemaId":7}', kind: 'other', isAtEntry: false }],
    [
      'the id of A in another case',
      { there: (knownIds) => broken(knownIds.beta.toUpperCase()), kind: 'other', isAtEntry: false },
    ],
    [
      'whole contracts of B',
      { there: (knownIds) => whole(knownIds.alpha, 'theirs'), kind: 'own', isAtEntry: false },
    ],
    [
      'broken contracts of B',
      { there: (knownIds) => broken(knownIds.alpha), kind: 'own', isAtEntry: false },
    ],
  ];

  it.each(cases)('%s', async (_, { there, kind, isAtEntry }) => {
    const world = await setup();
    const text = there(ids(world));

    if (isAtEntry) {
      await world.putOutside(text);
    }

    await enter(world);

    if (!isAtEntry) {
      await world.putOutside(text);
    }

    add(world);
    await saveOpen(world);
    const path = await only(world);

    expect(await world.onDisk(path)).toBe(text);
    expect(await written(world)).toEqual(['n1']);

    if (kind === 'other') {
      await says(world, 'editor.screen.alerts.contractsAsideOther', { path });
      expect(noticeText(i18n.t as TFunction, noticeOf(world)!)).not.toContain('sch_');
    } else {
      await says(world, (language) => OWN[language](path), {});
    }
  });
});

/** A third schema, D, as git would bring it. */
async function addSchemaD(world: World) {
  await world.putOutside(
    serializeSchema(blankSchema({ id: 'sch_d', name: 'Склад', nodes: [], edges: [] })),
    schemaPathOf(world, 'd.json'),
  );
  await editManifest(world, (all) => [
    ...all,
    { id: 'sch_d', name: 'Склад', file: 'schemas/d.json' },
  ]);
}

describe('S-3: a write that failed after the copy: the path and the owner are of one copy', () => {
  async function failed() {
    const world = await setup();

    await enter(world);
    const first = whole(world.betaId);

    await world.putOutside(first);
    add(world);
    world.storage.failOn('writeText', { match: world.contractsPath });
    await saveOpen(world);
    expect(noticeOf(world)).toBeNull();
    world.storage.clearFailures();

    return { world, first, path: await only(world) };
  }

  const again = async (world: World) => {
    add(world, 'n2');
    await saveOpen(world);
  };

  const owner = (path: string, world: World) => ({
    owner: 'Заказы',
    path,
    file: fileOfSchemaA(world),
  });

  it.each(['nothing changes', 'the file is removed'])('%s', async (between) => {
    const { world, first, path } = await failed();

    if (between === 'the file is removed') {
      await world.storage.inner.remove(world.contractsPath);
    }

    await again(world);
    expect(await only(world)).toBe(path);
    expect(await world.onDisk(path)).toBe(first);
    await says(world, 'editor.screen.alerts.contractsAsideOwner', owner(path, world));
  });

  it.each([
    ['contracts of nobody', () => whole('sch_gone'), 'other'],
    ['contracts of a third schema', () => whole('sch_d'), 'third'],
    ['contracts of B itself', (knownIds: Ids) => whole(knownIds.alpha, 'theirs'), 'own'],
  ])('the file is replaced by %s: the second copy and its owner', async (_, there, kind) => {
    const { world, path } = await failed();

    if (kind === 'third') {
      await addSchemaD(world);
    }

    const text = there(ids(world));

    await world.putOutside(text);
    await again(world);
    const names = await copies(world);

    expect(names).toHaveLength(2);
    const second = names
      .map((name) => schemaPathOf(world, name))
      .find((filePath) => filePath !== path)!;

    expect(await world.onDisk(second)).toBe(text);

    if (kind === 'other') {
      await says(world, 'editor.screen.alerts.contractsAsideOther', { path: second });
    } else if (kind === 'own') {
      await says(world, (language) => OWN[language](second), {});
    } else {
      await says(world, 'editor.screen.alerts.contractsAsideOwner', {
        owner: 'Склад',
        path: second,
        file: 'd.contracts.json',
      });
    }
  });

  it('only project.json failed: the strip at once, and no second copy by the repeat', async () => {
    const world = await setup();

    await enter(world);
    await world.putOutside(whole(world.betaId));
    add(world);
    world.storage.failOn('writeText', { match: manifestPath(world) });
    await saveOpen(world);
    const path = await only(world);

    await says(world, 'editor.screen.alerts.contractsAsideOwner', owner(path, world));
    world.storage.clearFailures();
    await again(world);
    expect(await only(world)).toBe(path);
    await says(world, 'editor.screen.alerts.contractsAsideOwner', owner(path, world));
  });

  it('after the strip was closed, the next write of B says nothing', async () => {
    const { world } = await failed();

    await again(world);
    world.session.report(null);
    add(world, 'n3');
    await saveOpen(world);
    expect(noticeOf(world)).toBeNull();
    expect(await copies(world)).toHaveLength(1);
  });

  it('another schema is opened before the write ends: the strip still names the owner of its copy', async () => {
    const world = await setup();

    await enter(world);
    await world.putOutside(whole(world.betaId));
    add(world);
    const held = world.storage.hold('writeText', (filePath) => filePath === world.contractsPath);
    const saving = saveOpen(world);

    await held.reached;
    const switching = world.session.select(world.betaId);

    held.release();
    await Promise.all([saving, switching]);
    // The other schema opens after that write: the strip over it is still of the copy it names
    await vi.waitFor(() => expect(world.open().schemaId).toBe(world.betaId), { timeout: 5000 });
    await says(world, 'editor.screen.alerts.contractsAsideOwner', owner(await only(world), world));
  });
});

describe('S-4 / G-9 / G-12: "Start over" says whose contracts were in the file', () => {
  type Key = 'editor.screen.alerts.contractsStartedOverOwner' | 'started' | 'appeared';
  const STARTED: Record<Language, (filePath: string) => string> = {
    ru: (filePath) => `Контракты начаты заново. Прежний файл сохранён рядом как ${filePath}.`,
    en: (filePath) =>
      `Contracts started over. The previous file has been kept next to it as ${filePath}.`,
    uk: (filePath) => `Контракти почато заново. Попередній файл збережено поруч як ${filePath}.`,
  };
  const OWNER: Key = 'editor.screen.alerts.contractsStartedOverOwner';
  const own = (knownIds: Ids) => whole(knownIds.alpha, 'theirs');
  const orphan = (knownIds: Ids) =>
    serializeContracts(docOf(knownIds.alpha, { gone: [http('x')] }));

  interface PanelCase {
    first: ((knownIds: Ids) => string) | null;
    panel: string;
    then: ((knownIds: Ids) => string) | null;
    key: Key;
  }

  const rows: [string, PanelCase][] = [
    [
      'whole of A',
      { first: (knownIds) => whole(knownIds.beta), panel: 'foreign', then: null, key: OWNER },
    ],
    [
      'broken of A',
      { first: (knownIds) => broken(knownIds.beta), panel: 'corrupt', then: null, key: OWNER },
    ],
    [
      'broken of nobody',
      { first: () => broken('sch_gone'), panel: 'corrupt', then: null, key: 'started' },
    ],
    ['not JSON', { first: () => 'not json', panel: 'corrupt', then: null, key: 'started' }],
    [
      'whole of A, replaced by B',
      { first: (knownIds) => whole(knownIds.beta), panel: 'foreign', then: own, key: 'started' },
    ],
    [
      'no file, A appears',
      { first: null, panel: 'missing', then: (knownIds) => whole(knownIds.beta), key: OWNER },
    ],
    ['no file, B appears', { first: null, panel: 'missing', then: own, key: 'appeared' }],
    [
      'no file, a file of nobody appears',
      { first: null, panel: 'missing', then: () => 'not json', key: 'appeared' },
    ],
    [
      'whole of A, B with a stray edge',
      { first: (knownIds) => whole(knownIds.beta), panel: 'foreign', then: orphan, key: 'started' },
    ],
    [
      'no file, B with a stray edge appears',
      { first: null, panel: 'missing', then: orphan, key: 'appeared' },
    ],
  ];

  it.each(rows)('%s', async (_, { first, panel, then, key }) => {
    // The panel "not found" needs an edge that promises contracts
    const world = await createWorld({
      hasBeta: true,
      index: panel === 'missing' ? { e1: 1 } : {},
      contracts: null,
    });

    await editManifest(world, (all) =>
      all.map((entry) => (entry.id === world.betaId ? { ...entry, name: 'Заказы' } : entry)),
    );

    if (first) {
      await world.putOutside(first(ids(world)));
    }

    await world.open().contracts.enter();
    const phase = world.phase();

    expect(phase.kind === 'blocked' && phase.block.code).toBe(panel);

    if (then) {
      await world.putOutside(then(ids(world)));
    }

    const before = await world.onDisk();

    await world.open().contracts.startOver();
    const path = await only(world);

    expect(await world.onDisk(path)).toBe(before);
    expect(await written(world)).toEqual([]);

    if (key === OWNER) {
      await says(world, OWNER, { owner: 'Заказы', path, file: fileOfSchemaA(world) });
    } else {
      await says(world, (language) => (key === 'started' ? STARTED : OWN)[language](path), {});
    }
  });

  it('G-12: the session still remembers the stray edge: its own copy under the old name is copied again', async () => {
    const world = await createWorld({ index: {}, contracts: 'not json' });

    await world.open().contracts.enter();
    const stray = serializeContracts(docOf(world.alphaId, { gone: [http('x')] }));

    await world.putOutside(stray);
    await world.open().contracts.startOver();
    expect(noticeOf(world)!.kind).toBe('contractsStartedOver');
    const first = (await copies(world)).map((copy) => schemaPathOf(world, copy));

    expect(first).toHaveLength(1);
    // The person gives the copy its name back
    await world.storage.inner.remove(first[0]!);
    await world.putOutside(stray);
    world.session.report(null);
    addContract(world, 'e1', http('n1'));
    await saveOpen(world);
    const path = await only(world);

    expect(await world.onDisk(path)).toBe(stray);

    for (const language of LANGUAGES) {
      await setLanguage(language);
      const shown = noticeText(i18n.t as TFunction, noticeOf(world)!);

      expect(shown).toContain(path);
      expect(shown).not.toBe(OWN[language](path));
    }

    expect(noticeOf(world)).toMatchObject({ kind: 'contractsAside', hasDropped: true });
  });

  // A panel after a failed write: built on the part itself, the session does not release unsaved contracts.
  // `later`: what is put in the place of the file before the next entry; on each panel it is gone before "Start over"
  const later: [string, ((knownIds: Ids) => string) | null][] = [
    ['missing', null],
    ['corrupt', (knownIds) => broken(knownIds.alpha)],
    ['foreign', (knownIds) => whole(knownIds.beta)],
  ];

  /** The part alone over a world whose edge e1 promises a contract and whose C file holds a stray one. */
  async function enteredPart() {
    const stray = (id: string) => serializeContracts(docOf(id, { gone: [http('x')] }));
    const world = await createWorld({
      hasBeta: true,
      index: { e1: 1 },
      contracts: ({ alpha }) => stray(alpha),
    });
    const store = createEditorStore(world.open().store.getState().schema);
    const onAside = vi.fn();
    const queue = createProjectWriteQueue({
      storage: world.storage,
      initial: world.project,
      onProject: () => {},
    });
    const part = createSessionContracts({
      storage: world.storage,
      queue,
      store,
      schemaId: world.alphaId,
      hasSettledContracts: () => true,
      isCurrent: () => true,
      onAside,
    });

    await part.contracts.enter();

    return { world, store, onAside, part };
  }

  // The release took the counts from the document: the edge promises a contract again
  function promiseOneContract(store: ReturnType<typeof createEditorStore>) {
    const { schema } = store.getState();

    store.setState({
      schema: {
        ...schema,
        edges: schema.edges.map((edge) =>
          edge.id === 'e1' ? { ...edge, contractCount: 1 } : edge,
        ),
      },
    });
  }

  it.each(later)(
    'the copy of an earlier write with a stray edge, named by "Start over" on the panel "%s", says its own reason',
    async (panel, text) => {
      const { world, store, onAside, part } = await enteredPart();
      const there = await world.onDisk();

      world.storage.failOn('writeText', { match: world.contractsPath });
      await expect(part.write(docOf(world.alphaId, { e1: [http('n1')] }))).rejects.toThrow();
      world.storage.clearFailures();
      expect(onAside).not.toHaveBeenCalled();
      const path = await only(world);

      if (text) {
        await world.putOutside(text(ids(world)));
      } else {
        await world.storage.inner.remove(world.contractsPath);
      }

      part.contracts.leave();
      await nextTask();
      promiseOneContract(store);
      await part.contracts.enter();
      const phase = store.getState().contracts;

      expect(phase.kind === 'blocked' && phase.block.code).toBe(panel);

      if (text) {
        await world.storage.inner.remove(world.contractsPath);
      }

      await part.contracts.startOver();
      expect(onAside.mock.calls).toEqual([[{ path, hasDropped: true }, 'appeared']]);
      expect(await only(world)).toBe(path);
      expect(await world.onDisk(path)).toBe(there);
    },
  );
});
