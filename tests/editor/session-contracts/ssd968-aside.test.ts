// SSD-968 (tester): whose contracts the copy holds, in the strip after a write and after "Start over".
// Scenarios S-1…S-4. Beta is the schema A of the requirement (renamed "Заказы"), the open one is B. The texts are
// those of the requirement (`ssd968-texts.ts`), the expectations are typed by hand.
import type { TFunction } from 'i18next';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '../../../src/editor/core/store';
import { createProjectWriteQueue } from '../../../src/features/editor/screen/project-write-queue';
import { createSessionContracts } from '../../../src/features/editor/screen/session-contracts';
import { i18n, initI18n, setLanguage } from '../../../src/i18n';
import { blankSchema } from '../../../src/model/fixtures';
import { noticeText } from '../../../src/features/editor/screen/errors';
import { serializeContracts, serializeSchema } from '../../../src/storage/serialization';
import { LANGS, say, type Lang } from './ssd968-texts';
import { addContract, docOf, http, settleAll, world, type World } from './support';

beforeAll(async () => {
  await initI18n('en');
});
afterAll(async () => {
  await setLanguage('en');
});

type Ids = { alpha: string; beta: string };
const COPY = /\.contracts\.\d{8}T\d{6}Z(-\d+)?\.bak\.json$/;
const manifestPath = (w: World) => w.storage.join(w.project.dir, 'project.json');
const at = (w: World, name: string) => w.storage.join(w.project.dir, 'schemas', name);

type Entry = { id: string; name: string; file: string };

/** project.json changed outside the app. */
async function editManifest(w: World, change: (schemas: Entry[]) => Entry[]) {
  const manifest = JSON.parse(await w.onDisk(manifestPath(w))) as { schemas: Entry[] };

  manifest.schemas = change(manifest.schemas);
  await w.putOutside(JSON.stringify(manifest), manifestPath(w));
}

/** B is open with no contracts on its edges; A is «Заказы» in project.json, not in the memory of the window. */
async function setup(c: string | null = null) {
  const w = await world({ beta: true, index: {}, c: c === null ? null : () => c });

  await editManifest(w, (all) =>
    all.map((e) => (e.id === w.betaId ? { ...e, name: 'Заказы' } : e)),
  );

  return w;
}

const ids = (w: World): Ids => ({ alpha: w.alphaId, beta: w.betaId });
const fileOfA = (w: World) =>
  w.project.manifest.schemas
    .find((e) => e.id === w.betaId)!
    .file.split('/')[1]!
    .replace('.json', '.contracts.json');

const whole = (schemaId: string, id = 'other_1') =>
  serializeContracts(docOf(schemaId, { e1: [http(id)] }));
const broken = (schemaId: string) => JSON.stringify({ schemaId, edges: 5 });

const copies = async (w: World) => (await w.names()).filter((name) => COPY.test(name)).sort();
const only = async (w: World) => {
  const names = await copies(w);

  expect(names).toHaveLength(1);

  return at(w, names[0]!);
};

const notice = (w: World) => w.session.getSnapshot().notice;

/** The text of the strip, word for word, in the three languages. */
async function says(
  w: World,
  key: Parameters<typeof say>[0] | ((lang: Lang) => string),
  params: Record<string, string>,
) {
  for (const lang of LANGS) {
    await setLanguage(lang);
    const shown = noticeText(i18n.t as TFunction, notice(w)!);

    expect(shown).toBe(typeof key === 'function' ? key(lang) : say(key, lang, params));
  }

  await setLanguage('en');
}

// the texts of the file of this schema are not changed by the ticket: typed from the product before it
const OWN: Record<Lang, (path: string) => string> = {
  ru: (p) =>
    `Файл контрактов появился на диске после того, как контракты были прочитаны. Он сохранён рядом как ${p}; записаны контракты из приложения.`,
  en: (p) =>
    `The contracts file appeared on disk after the contracts were read. It has been kept next to it as ${p}; the contracts from the app were saved.`,
  uk: (p) =>
    `Файл контрактів з’явився на диску після того, як контракти було прочитано. Його збережено поруч як ${p}; записано контракти із застосунку.`,
};

const add = (w: World, id = 'n1') => addContract(w, 'e1', http(id));
const save = (w: World) => w.open().persistence.save();
const enter = async (w: World) => {
  await w.open().contracts.enter();
  expect(w.phase().kind).toBe('ready');
};

const written = async (w: World) => {
  const doc = JSON.parse(await w.onDisk()) as {
    schemaId: string;
    edges: Record<string, { id: string }[]>;
  };

  expect(doc.schemaId).toBe(w.alphaId);

  return Object.values(doc.edges).flatMap((list) => list.map((c) => c.id));
};

describe('S-1: the strip names the schema whose contracts went to the copy', () => {
  it.each([
    'whole contracts of A appear',
    'broken contracts of A appear',
    'A is back in project.json over contracts that lay there',
    'whole contracts of A appear and project.json is gone',
  ])('%s', async (state) => {
    const late = state.startsWith('A is back');
    const w = await setup();
    // the returned schema is one the window has never listed; its file is schemas/a.json
    const owner = late ? 'sch_a' : w.betaId;
    const name = late ? 'a.contracts.json' : fileOfA(w);
    const text = state.startsWith('broken') ? broken(owner) : whole(owner);

    if (late) {
      await w.putOutside(text);
    }

    await enter(w);

    if (late) {
      await w.putOutside(
        serializeSchema(blankSchema({ id: owner, name: 'Заказы', nodes: [], edges: [] })),
        at(w, 'a.json'),
      );
      await editManifest(w, (all) => [
        ...all,
        { id: owner, name: 'Заказы', file: 'schemas/a.json' },
      ]);
    } else {
      await w.putOutside(text);
    }

    const noManifest = state.endsWith('is gone');

    if (noManifest) {
      await w.storage.inner.remove(manifestPath(w));
    }

    const aPath = at(w, name);

    await w.putOutside('A keeps this', aPath);
    add(w);
    await save(w);
    const path = await only(w);

    expect(await w.onDisk(path)).toBe(text);
    expect(await written(w)).toEqual(['n1']);
    expect(await w.onDisk(aPath)).toBe('A keeps this');
    // without project.json the list is the one in the memory of the window, where A still has its first name (G-10)
    await says(w, 'editor.screen.alerts.contractsAsideOwner', {
      owner: noManifest ? 'Beta' : 'Заказы',
      path,
      file: name,
    });
  });

  it.each([
    ['an empty name: the stem of its file', '  ', 'stem'],
    ['a name that looks like a placeholder', '{{path}} $t(errors.io) <b>«x»</b>', 'same'],
    ['a name of 200 letters with a line break', `Я\n${'я'.repeat(198)}`, 'same'],
  ])('%s', async (_, name, expected) => {
    const w = await setup();

    await editManifest(w, (all) => all.map((e) => (e.id === w.betaId ? { ...e, name } : e)));
    await enter(w);
    await w.putOutside(whole(w.betaId));
    add(w);
    await save(w);
    const stem = fileOfA(w).replace('.contracts.json', '');

    await says(w, 'editor.screen.alerts.contractsAsideOwner', {
      owner: expected === 'stem' ? stem : name,
      path: await only(w),
      file: fileOfA(w),
    });
  });

  it('the schema of A lies in another folder: the whole path of its contracts file (G-17)', async () => {
    const w = await setup();

    await editManifest(w, (all) =>
      all.map((e) => (e.id === w.betaId ? { ...e, file: 'schemas/sub/a.json' } : e)),
    );
    await enter(w);
    await w.putOutside(whole(w.betaId));
    add(w);
    await save(w);
    await says(w, 'editor.screen.alerts.contractsAsideOwner', {
      owner: 'Заказы',
      path: await only(w),
      file: 'schemas/sub/a.contracts.json',
    });
  });
});

describe('S-2: nobody to name, or a file of its own', () => {
  const cases: [string, (i: Ids) => string, 'other' | 'own', boolean][] = [
    ['contracts of a schema that is not here, at entry', () => whole('sch_gone'), 'other', true],
    ['not JSON', () => 'not json', 'other', false],
    ['the schema file of A', (i) => JSON.stringify({ id: i.beta, nodes: [] }), 'other', false],
    ['an id with U+FFFD', (i) => `{"schemaId":"${i.beta}\uFFFD","edges":{}}`, 'other', false],
    ['the id constructor', () => broken('constructor'), 'other', false],
    ['the id __proto__', () => broken('__proto__'), 'other', false],
    ['an id that is a number', () => '{"schemaId":7}', 'other', false],
    ['the id of A in another case', (i) => broken(i.beta.toUpperCase()), 'other', false],
    ['whole contracts of B', (i) => whole(i.alpha, 'theirs'), 'own', false],
    ['broken contracts of B', (i) => broken(i.alpha), 'own', false],
  ];

  it.each(cases)('%s', async (_, there, kind, atEntry) => {
    const w = await setup();
    const text = there(ids(w));

    if (atEntry) {
      await w.putOutside(text);
    }

    await enter(w);

    if (!atEntry) {
      await w.putOutside(text);
    }

    add(w);
    await save(w);
    const path = await only(w);

    expect(await w.onDisk(path)).toBe(text);
    expect(await written(w)).toEqual(['n1']);

    if (kind === 'other') {
      await says(w, 'editor.screen.alerts.contractsAsideOther', { path });
      expect(noticeText(i18n.t as TFunction, notice(w)!)).not.toContain('sch_');
    } else {
      await says(w, (lang) => OWN[lang](path), {});
    }
  });
});

/** A third schema, D «Склад», as git would bring it. */
async function addD(w: World) {
  await w.putOutside(
    serializeSchema(blankSchema({ id: 'sch_d', name: 'Склад', nodes: [], edges: [] })),
    at(w, 'd.json'),
  );
  await editManifest(w, (all) => [...all, { id: 'sch_d', name: 'Склад', file: 'schemas/d.json' }]);
}

describe('S-3: a write that failed after the copy: the path and the owner are of one copy', () => {
  async function failed() {
    const w = await setup();

    await enter(w);
    const first = whole(w.betaId);

    await w.putOutside(first);
    add(w);
    w.storage.failOn('writeText', w.cPath);
    await save(w);
    expect(notice(w)).toBeNull();
    w.storage.clearFailures();

    return { w, first, path: await only(w) };
  }

  const again = async (w: World) => {
    add(w, 'n2');
    await save(w);
  };

  const owner = (path: string, w: World) => ({ owner: 'Заказы', path, file: fileOfA(w) });

  it.each(['nothing changes', 'the file is removed'])('%s', async (between) => {
    const { w, first, path } = await failed();

    if (between === 'the file is removed') {
      await w.storage.inner.remove(w.cPath);
    }

    await again(w);
    expect(await only(w)).toBe(path);
    expect(await w.onDisk(path)).toBe(first);
    await says(w, 'editor.screen.alerts.contractsAsideOwner', owner(path, w));
  });

  it.each([
    ['contracts of nobody', () => whole('sch_gone'), 'other'],
    ['contracts of a third schema', () => whole('sch_d'), 'third'],
    ['contracts of B itself', (i: Ids) => whole(i.alpha, 'theirs'), 'own'],
  ])('the file is replaced by %s: the second copy and its owner', async (_, there, kind) => {
    const { w, path } = await failed();

    if (kind === 'third') {
      await addD(w);
    }

    const text = there(ids(w));

    await w.putOutside(text);
    await again(w);
    const names = await copies(w);

    expect(names).toHaveLength(2);
    const second = names.map((n) => at(w, n)).find((p) => p !== path)!;

    expect(await w.onDisk(second)).toBe(text);

    if (kind === 'other') {
      await says(w, 'editor.screen.alerts.contractsAsideOther', { path: second });
    } else if (kind === 'own') {
      await says(w, (lang) => OWN[lang](second), {});
    } else {
      await says(w, 'editor.screen.alerts.contractsAsideOwner', {
        owner: 'Склад',
        path: second,
        file: 'd.contracts.json',
      });
    }
  });

  it('only project.json failed: the strip at once, and no second copy by the repeat', async () => {
    const w = await setup();

    await enter(w);
    await w.putOutside(whole(w.betaId));
    add(w);
    w.storage.failOn('writeText', manifestPath(w));
    await save(w);
    const path = await only(w);

    await says(w, 'editor.screen.alerts.contractsAsideOwner', owner(path, w));
    w.storage.clearFailures();
    await again(w);
    expect(await only(w)).toBe(path);
    await says(w, 'editor.screen.alerts.contractsAsideOwner', owner(path, w));
  });

  it('after the strip was closed, the next write of B says nothing', async () => {
    const { w } = await failed();

    await again(w);
    w.session.report(null);
    add(w, 'n3');
    await save(w);
    expect(notice(w)).toBeNull();
    expect(await copies(w)).toHaveLength(1);
  });

  it('another schema is opened before the write ends: the strip still names the owner of its copy', async () => {
    const w = await setup();

    await enter(w);
    await w.putOutside(whole(w.betaId));
    add(w);
    const held = w.storage.hold('writeText', (p) => p === w.cPath);
    const saving = save(w);

    await held.reached;
    const switching = w.session.select(w.betaId);

    held.release();
    await Promise.all([saving, switching]);
    // the other schema opens after that write (SSD-946): the strip over it is still of the copy it names
    await vi.waitFor(() => expect(w.open().schemaId).toBe(w.betaId), { timeout: 5000 });
    await says(w, 'editor.screen.alerts.contractsAsideOwner', owner(await only(w), w));
  });
});

describe('S-4 / G-9 / G-12: "Start over" says whose contracts were in the file', () => {
  type Key = 'editor.screen.alerts.contractsStartedOverOwner' | 'started' | 'appeared';
  const STARTED: Record<Lang, (p: string) => string> = {
    ru: (p) => `Контракты начаты заново. Прежний файл сохранён рядом как ${p}.`,
    en: (p) => `Contracts started over. The previous file has been kept next to it as ${p}.`,
    uk: (p) => `Контракти почато заново. Попередній файл збережено поруч як ${p}.`,
  };
  const OWNER: Key = 'editor.screen.alerts.contractsStartedOverOwner';
  const own = (i: Ids) => whole(i.alpha, 'theirs');
  const orphan = (i: Ids) => serializeContracts(docOf(i.alpha, { gone: [http('x')] }));

  const rows: [string, ((i: Ids) => string) | null, string, ((i: Ids) => string) | null, Key][] = [
    ['whole of A', (i) => whole(i.beta), 'foreign', null, OWNER],
    ['broken of A', (i) => broken(i.beta), 'corrupt', null, OWNER],
    ['broken of nobody', () => broken('sch_gone'), 'corrupt', null, 'started'],
    ['not JSON', () => 'not json', 'corrupt', null, 'started'],
    ['whole of A, replaced by B', (i) => whole(i.beta), 'foreign', own, 'started'],
    ['no file, A appears', null, 'missing', (i) => whole(i.beta), OWNER],
    ['no file, B appears', null, 'missing', own, 'appeared'],
    ['no file, a file of nobody appears', null, 'missing', () => 'not json', 'appeared'],
    ['whole of A, B with a stray edge', (i) => whole(i.beta), 'foreign', orphan, 'started'],
    ['no file, B with a stray edge appears', null, 'missing', orphan, 'appeared'],
  ];

  it.each(rows)('%s', async (_, first, panel, then, key) => {
    // the panel "not found" needs an edge that promises contracts
    const w = await world({ beta: true, index: panel === 'missing' ? { e1: 1 } : {}, c: null });

    await editManifest(w, (all) =>
      all.map((e) => (e.id === w.betaId ? { ...e, name: 'Заказы' } : e)),
    );

    if (first) {
      await w.putOutside(first(ids(w)));
    }

    await w.open().contracts.enter();
    const phase = w.phase();

    expect(phase.kind === 'blocked' && phase.block.code).toBe(panel);

    if (then) {
      await w.putOutside(then(ids(w)));
    }

    const before = await w.onDisk();

    await w.open().contracts.startOver();
    const path = await only(w);

    expect(await w.onDisk(path)).toBe(before);
    expect(await written(w)).toEqual([]);

    if (key === OWNER) {
      await says(w, OWNER, { owner: 'Заказы', path, file: fileOfA(w) });
    } else {
      await says(w, (lang) => (key === 'started' ? STARTED : OWN)[lang](path), {});
    }
  });

  it('G-12: the session still remembers the stray edge: its own copy under the old name is copied again', async () => {
    const w = await world({ index: {}, c: 'not json' });

    await w.open().contracts.enter();
    const stray = serializeContracts(docOf(w.alphaId, { gone: [http('x')] }));

    await w.putOutside(stray);
    await w.open().contracts.startOver();
    expect(notice(w)!.kind).toBe('contractsStartedOver');
    const first = (await copies(w)).map((n) => at(w, n));

    expect(first).toHaveLength(1);
    // the person gives the copy its name back
    await w.storage.inner.remove(first[0]!);
    await w.putOutside(stray);
    w.session.report(null);
    addContract(w, 'e1', http('n1'));
    await save(w);
    const path = await only(w);

    expect(await w.onDisk(path)).toBe(stray);

    for (const lang of LANGS) {
      await setLanguage(lang);
      const shown = noticeText(i18n.t as TFunction, notice(w)!);

      expect(shown).toContain(path);
      expect(shown).not.toBe(OWN[lang](path));
    }

    expect(notice(w)).toMatchObject({ kind: 'contractsAside', dropped: true });
  });

  // a panel after a failed write: built on the part itself, the session does not release unsaved contracts.
  // `later`: what is put in the place of the file before the next entry; on each panel it is gone before "Start over"
  const later: [string, ((i: Ids) => string) | null][] = [
    ['missing', null],
    ['corrupt', (i) => broken(i.alpha)],
    ['foreign', (i) => whole(i.beta)],
  ];

  it.each(later)(
    'the copy of an earlier write with a stray edge, named by "Start over" on the panel "%s", says its own reason',
    async (panel, text) => {
      const stray = (id: string) => serializeContracts(docOf(id, { gone: [http('x')] }));
      const w = await world({ beta: true, index: { e1: 1 }, c: ({ alpha }) => stray(alpha) });
      const store = createEditorStore(w.open().store.getState().schema);
      const onAside = vi.fn();
      const queue = createProjectWriteQueue({
        storage: w.storage,
        initial: w.project,
        onProject: () => {},
      });
      const part = createSessionContracts({
        storage: w.storage,
        queue,
        store,
        schemaId: w.alphaId,
        contractsSettled: () => true,
        isCurrent: () => true,
        onAside,
      });

      await part.contracts.enter();
      const there = await w.onDisk();

      w.storage.failOn('writeText', w.cPath);
      await expect(part.write(docOf(w.alphaId, { e1: [http('n1')] }))).rejects.toThrow();
      w.storage.clearFailures();
      expect(onAside).not.toHaveBeenCalled();
      const path = await only(w);

      if (text) {
        await w.putOutside(text(ids(w)));
      } else {
        await w.storage.inner.remove(w.cPath);
      }

      part.contracts.leave();
      await settleAll();
      // the release took the counts from the document: the edge promises a contract again
      const { schema } = store.getState();

      store.setState({
        schema: {
          ...schema,
          edges: schema.edges.map((e) => (e.id === 'e1' ? { ...e, contractCount: 1 } : e)),
        },
      });
      await part.contracts.enter();
      const phase = store.getState().contracts;

      expect(phase.kind === 'blocked' && phase.block.code).toBe(panel);

      if (text) {
        await w.storage.inner.remove(w.cPath);
      }

      await part.contracts.startOver();
      expect(onAside.mock.calls).toEqual([[{ path, dropped: true }, 'appeared']]);
      expect(await only(w)).toBe(path);
      expect(await w.onDisk(path)).toBe(there);
    },
  );
});
