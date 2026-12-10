import type { TFunction } from 'i18next';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { i18n, initI18n, setLanguage } from '../../../i18n';
import { ModelError } from '../../../model/ops';
import { noticeText } from './errors';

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
      'Изменение не применено: к заметке нельзя провести связь.',
    );
  });
  it('uk', async () => {
    await setLanguage('uk');
    expect(text(rejected('note_edge'))).toBe(
      'Зміну не застосовано: до нотатки не можна провести зв’язок.',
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
