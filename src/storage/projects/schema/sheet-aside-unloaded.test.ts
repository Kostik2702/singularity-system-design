import { describe, expect, it, vi } from 'vitest';
import { COPY, SHEET, copiesIn, foreignText, openedSheet, save } from './testing/sheet-room';

const chunk = vi.hoisted(() => ({ isMissing: true }));

vi.mock('./sheet-aside', async (importOriginal) => {
  if (chunk.isMissing) {
    throw new Error('The chunk did not load');
  }

  return importOriginal<typeof import('./sheet-aside')>();
});

describe('the code of the copy does not load', () => {
  it('leaves the sheet as it lay, and the next save copies once', async () => {
    const room = await openedSheet();
    const foreign = new TextEncoder().encode(foreignText(room));

    await room.storage.writeBytes(SHEET, foreign);

    const refused = await save(room);

    expect(refused).toMatchObject({ ok: false, error: { code: 'io', path: SHEET } });
    expect(refused.sheet).toEqual({ known: room.known });
    expect(await room.storage.readBytes(SHEET)).toEqual(foreign);
    expect(await copiesIn(room)).toEqual([]);
    chunk.isMissing = false;

    const again = await save(room, refused.sheet?.known);

    expect(again.sheet?.copy).toEqual({ path: COPY });
    expect(await copiesIn(room)).toHaveLength(1);
  });
});
