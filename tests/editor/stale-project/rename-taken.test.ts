// @vitest-environment node
// SSD-944 (tester), S-3, S-4 and S-9 through the session: X is open and is renamed, its entry is gone, and another program
// gives x.json away between two readings of it. What the person sees: the refusal, the bar, and what «Сохранить схему» does.
import { describe, expect, it } from 'vitest';
import { barStands } from '../../../src/features/editor/screen/project-session';
import { contractsOf, part, schemaOf, text } from '../../storage/stale-project/support';
import { D, X, XC, Z, afterRead, room, undo, whole } from './loss';
import type { Stage } from './loss';
import { allWrites } from './move';
import { until } from './stage';

const yOf = (more: object = {}) => text({ ...schemaOf('sch_y', 'y'), ...more });
const listY = (s: Stage) => s.w.edit((all) => [...all, { id: 'sch_y', file: X.file, name: 'y' }]);
const bar = (s: Stage) => barStands(s.session.getSnapshot(), false);
const list = (s: Stage) => s.session.getSnapshot().project.manifest.schemas.map((e) => e.id);

type Row = [nth: number, what: string, content: string | null, code: string, stands: boolean];
const ROWS: Row[] = [
  [1, 'Y with an entry', yOf(), 'schema_not_found', true],
  [1, 'Y', yOf(), 'schema_not_found', true],
  [2, 'Y with an entry', yOf(), 'schema_not_found', true],
  [2, 'Y', yOf(), 'schema_not_found', true],
  [2, 'Y with a BOM', `\uFEFF${yOf()}`, 'schema_not_found', true],
  [2, 'Y of a newer version', yOf({ formatVersion: 999 }), 'schema_not_found', true],
  [2, 'nothing', null, 'not_found', true],
  [2, 'a sheet without an id', text({ formatVersion: 1 }), 'corrupt', false],
  [2, 'a text that is no JSON', '<<<<<<< HEAD', 'corrupt', false],
  [2, 'an empty file', '', 'corrupt', false],
  [
    2,
    'X of a newer version',
    text({ ...schemaOf(X.id, X.name), formatVersion: 999 }),
    'newer_version',
    false,
  ],
];

describe('S-3: X is open, its entry is gone, x.json is changed while it is renamed', () => {
  it.each(ROWS)('after the reading %i: %s', async (nth, what, content, code, stands) => {
    const s = await room();

    await s.dropEntry();
    let lay: Record<string, string> = {};
    const hook = afterRead(s.st, X.file, nth, async () => {
      if (content === null) {
        await s.w.remove(X.file);
      } else {
        await s.w.put(X.file, content);
      }

      if (what === 'Y with an entry') {
        await listY(s);
      }

      lay = await s.w.snap();
    });
    const answer = await s.session.rename(X.id, 'New');

    expect(hook.fired()).toBe(true);
    expect(await s.w.snap()).toEqual(lay);
    expect(answer).toMatchObject({ ok: false, error: { code } });
    expect(allWrites(s)).toEqual([]);
    expect(bar(s)).toBe(stands);

    if (!stands) {
      return;
    }

    s.session.saveLost();
    const file = content === null ? X.file : 'schemas/x-2.json';

    await until(async () => expect(await s.w.fileOf(X.id)).toBe(file));
    await until(() => expect(s.status()).toBe('saved'));
    await whole(s, { file });

    if (content !== null) {
      expect((await s.w.snap())[X.file]).toBe(lay[X.file]);
    }

    if (what === 'Y with an entry') {
      expect(await s.w.fileOf('sch_y')).toBe(X.file);
    }

    expect(bar(s)).toBe(false);
  });
});

describe('S-4: not X alone is lost, or another schema is renamed', () => {
  it('X, Z and D are lost, Y comes while z.json is looked for', async () => {
    const s = await room();

    await s.w.edit(() => []);

    for (const file of [Z.file, D.file]) {
      await s.w.remove(file);
    }

    let lay: Record<string, string> = {};

    s.st.before('readBytes', Z.file, 1, async () => {
      await s.w.put(X.file, yOf());
      await s.w.put(XC, text(contractsOf('sch_y')));
      await listY(s);
      lay = await s.w.snap();
    });
    expect(await s.session.rename(X.id, 'New')).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found' },
    });
    expect(lay[X.file]).toBeDefined();
    expect(await s.w.snap()).toEqual(lay);
    expect([...s.session.getSnapshot().removed].sort()).toEqual([D.id, X.id, Z.id]);
    // the open one stays in the list
    expect(list(s)).toEqual([X.id]);
    expect(bar(s)).toBe(true);
    s.session.saveLost();
    await until(async () => expect(await s.w.fileOf(X.id)).toBe('schemas/x-2.json'));
    await until(() => expect(s.status()).toBe('saved'));
    await whole(s, { file: 'schemas/x-2.json' });
    expect(part(await s.w.snap(), [X.file, XC])).toEqual(part(lay, [X.file, XC]));
  });
  it('Z is lost and renamed, X is open and in the project', async () => {
    const s = await room();

    await s.w.edit((all) => all.filter((e) => e.id !== Z.id));
    let lay: Record<string, string> = {};
    const hook = afterRead(s.st, Z.file, 2, async () => {
      await s.w.put(Z.file, yOf());
      lay = await s.w.snap();
    });

    expect(await s.session.rename(Z.id, 'New')).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found' },
    });
    expect(hook.fired()).toBe(true);
    expect(await s.w.snap()).toEqual(lay);
    expect([...s.session.getSnapshot().removed]).toEqual([Z.id]);
    expect(list(s)).toEqual([X.id, D.id]);
    expect(bar(s)).toBe(false);
  });
});

/** The lists were taken on b91385b, the code before the ticket, by this very file. */
describe('S-9: X is in its place: the calls are what they were, with «Отменить» in the middle too', () => {
  const [look, put] = ['readText project.json', 'writeText project.json'];
  const [seen, sheet, contracts] = [
    'readBytes schemas/x.json',
    'writeText schemas/x.json',
    'writeText schemas/x.contracts.json',
  ];
  const S = [look, seen, sheet, look, put];
  const C = [look, seen, contracts, look, put];

  it.each<[string, (s: Stage) => void, string[], string[]]>([
    // «Отменить» leaves the disk behind the window, so the same save writes the part once more
    ['the sheet', (s) => s.move(50), [...S, ...S], []],
    ['the contracts', (s) => s.retitle('t1'), [...C, ...C], []],
    ['a reversal', (s) => s.reverse(), [...C, ...C], []],
  ])('%s, undone while it is written', async (_n, edit, first, next) => {
    const s = await room();

    edit(s);
    s.st.before('readText', 'project.json', 1, () => undo(s));
    await s.save();
    expect(s.calls()).toEqual(first);
    s.st.log = [];
    await s.save();
    expect(s.calls()).toEqual(next);
    await whole(s);
  });
  it('X is renamed, an edit is undone meanwhile', async () => {
    const s = await room();

    s.retitle('t1');
    s.st.before('readText', 'project.json', 1, () => undo(s));
    expect(await s.session.rename(X.id, 'New')).toEqual({ ok: true });
    expect(s.calls()).toEqual([seen, look, sheet, look, put]);
    expect(s.status()).toBe('saved');
  });
});
