import type { TFunction } from 'i18next';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { i18n, initI18n, setLanguage } from '../../../i18n';
import { ModelError } from '../../../model/ops';
import { noticeText, ProjectOpError, saveErrorText } from './errors';

const rejected = (code: ConstructorParameters<typeof ModelError>[0]) =>
  ({ kind: 'rejected', error: new ModelError(code, 'x') }) as const;

beforeAll(() => initI18n('en'));
afterAll(() => setLanguage('en'));

const text = (notice: Parameters<typeof noticeText>[1]) => noticeText(i18n.t as TFunction, notice);

describe.each(['en', 'ru', 'uk'] as const)('noticeText in %s', (lang) => {
  beforeAll(() => setLanguage(lang));

  it('note_edge has its own text, different from the general refusal and from the empty name one', () => {
    const noteEdge = text(rejected('note_edge'));
    expect(noteEdge).not.toBe('');
    expect(noteEdge).not.toBe(text(rejected('not_found')));
    expect(noteEdge).not.toBe(text(rejected('empty_name')));
    expect(noteEdge).not.toMatch(/editor\.screen/);
  });

  it('the other codes still get the general refusal', () => {
    expect(text(rejected('not_found'))).toBe(text(rejected('duplicate_id')));
  });

  it('the dropped edges text carries the number', () => {
    for (const count of [1, 2, 5, 21]) {
      expect(text({ kind: 'noteEdgesDropped', count })).toContain(String(count));
    }
  });
});

describe('texts of note_edge, quoted', () => {
  it('en', async () => {
    await setLanguage('en');
    expect(text(rejected('note_edge'))).toBe(
      'The change was not applied: a note cannot have edges.',
    );
  });
  it('ru', async () => {
    await setLanguage('ru');
    expect(text(rejected('note_edge'))).toBe(
      'Изменение не применено: к узлу Note нельзя провести связь.',
    );
  });
  it('uk', async () => {
    await setLanguage('uk');
    expect(text(rejected('note_edge'))).toBe(
      'Зміну не застосовано: до вузла Note не можна провести зв’язок.',
    );
  });
});

describe('the plural of the dropped edges text', () => {
  it.each([
    ['en', 1, 'removed 1 edge attached'],
    ['en', 2, 'removed 2 edges attached'],
    ['ru', 1, 'убрана 1 связь'],
    ['ru', 2, 'убраны 2 связи'],
    ['ru', 5, 'убрано 5 связей'],
    ['ru', 21, 'убрана 21 связь'],
    ['uk', 1, 'прибрано 1 зв’язок'],
    ['uk', 3, 'прибрано 3 зв’язки'],
    ['uk', 5, 'прибрано 5 зв’язків'],
  ] as const)('%s, %i', async (lang, count, expected) => {
    await setLanguage(lang);
    expect(text({ kind: 'noteEdgesDropped', count })).toContain(expected);
  });
});

describe('the phase of the failure in a notice and in the save text', () => {
  const PATH = '/notes/p/schemas/a.json';
  const io = { code: 'io', path: PATH } as const;

  beforeAll(() => setLanguage('en'));

  it('a failed load says the file could not be read, not written', () => {
    const out = text({ kind: 'load', name: 'A', error: io });
    expect(out).toBe(`Could not open the diagram “A”. Could not read the file: ${PATH}`);
    expect(out).not.toContain('Could not write');
  });

  it.each([
    ['create', 'Could not create the diagram.'],
    ['rename', 'Could not rename the diagram.'],
    ['delete', 'Could not delete the diagram.'],
  ] as const)('a failed %s says the file could not be written, not read', (kind, head) => {
    const out = text({ kind, error: io });
    expect(out).toBe(`${head} Could not write the file: ${PATH}`);
    expect(out).not.toContain('Could not read');
  });

  it('a failed save carries the reason of the project failure', () => {
    expect(saveErrorText(i18n.t as TFunction, new ProjectOpError(io))).toBe(
      `Could not save the diagram. Could not write the file: ${PATH}`,
    );
    expect(
      saveErrorText(i18n.t as TFunction, new ProjectOpError({ code: 'corrupt', path: PATH })),
    ).toBe(`Could not save the diagram. The file is damaged: ${PATH}`);
  });

  it('a failed save with an error of another kind has no reason and no trailing space', () => {
    expect(saveErrorText(i18n.t as TFunction, new Error('boom'))).toBe(
      'Could not save the diagram.',
    );
    expect(saveErrorText(i18n.t as TFunction, null)).toBe('Could not save the diagram.');
  });
});
