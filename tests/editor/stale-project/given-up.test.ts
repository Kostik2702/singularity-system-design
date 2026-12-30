// @vitest-environment node
// SSD-934 (tester): another program took the entry of X out of project.json, the save of X was refused at project.json,
// and the person left X by "Don't save". By G-22 of SSD-798 that answer does not bring X back: the window writes nothing
// after it. By FR-8 of SSD-789 an entry whose file is there and is its own is not lost: the next write of project.json
// puts it back. "Saved" after an edit of X made anew means that X is in the project.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { D, X, Z } from '@tests/storage/stale-project/support';
import { MANIFEST, allWrites, discardBy, docOf, takeOut } from './move';
import { edited, until } from './stage';
import type { Stage } from './stage';

afterEach(() => vi.useRealTimers());

const listed = (s: Stage) => s.session.getSnapshot().project.manifest.schemas.map((e) => e.id);
const bar = (s: Stage) => isLostBarShown(s.session.getSnapshot(), false);

/** The files named and the entry of X are gone; X is edited, the save is refused, "Don't save" on the way to Z. */
async function givenUp(files: readonly string[]) {
  const s = await edited({ seeds: [X, Z, D] });

  await takeOut(s, files);
  s.move(500);
  s.st.break('writeText', MANIFEST);
  await s.save();
  expect(s.status()).toBe('error');
  s.st.mend();
  const from = s.st.log.length;

  await discardBy.select(s);

  return { s, from };
}

async function openX(s: Stage) {
  s.session.select(X.id);
  await until(() => expect(s.open().schemaId).toBe(X.id));
  await s.open().contracts.enter();
  expect(docOf(s)).not.toBeNull();
}

describe('SSD-934 "Don’t save" after a refused save of a schema whose entry is gone', () => {
  it('the entry and x.json were taken: not in the list, the bar stands over X, "Save" returns it', async () => {
    const { s, from } = await givenUp([X.file]);

    expect(allWrites(s, from)).toEqual([]);
    expect(listed(s)).toEqual([Z.id, D.id]);
    expect(await s.w.fileOf(X.id)).toBeUndefined();

    // the list has no row of X: only a call opens it, as in run 388 of the random model
    await openX(s);
    expect(bar(s)).toBe(true);
    expect(allWrites(s, from)).toEqual([]);
    expect(await s.w.fileOf(X.id)).toBeUndefined();

    await s.save();
    expect(s.status()).toBe('saved');
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.nodeOnDisk()).toEqual({ x: 500, y: 7 });
    expect(await s.titleOnDisk()).toBe('loaded');
    expect(listed(s)).toContain(X.id);
    expect(bar(s)).toBe(false);
  });

  it('the entry alone was taken: the next write of project.json returns it, the sheet is not touched', async () => {
    const { s, from } = await givenUp([]);

    expect(allWrites(s, from)).toEqual([]);
    expect(listed(s)).toContain(X.id);

    await openX(s);
    expect(bar(s)).toBe(false);
    expect(allWrites(s, from)).toEqual([]);
    expect(await s.w.fileOf(X.id)).toBeUndefined();

    const sheet = await s.w.get(X.file);

    expect(await s.session.rename(Z.id, 'New')).toEqual({ ok: true });
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.w.get(X.file)).toBe(sheet);
    expect(allWrites(s, from)).not.toContain(`writeText ${X.file}`);
    expect(s.status()).toBe('saved');
  });

  it('X is edited anew: "saved" only with its entry in project.json', async () => {
    const { s } = await givenUp([]);

    await openX(s);
    s.move(900);
    s.st.break('writeText', MANIFEST);
    await s.save();
    expect(s.status()).toBe('error');
    expect(await s.w.fileOf(X.id)).toBeUndefined();

    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.nodeOnDisk()).toEqual({ x: 900, y: 7 });
  });
});
