import { describe, expect, it } from 'vitest';
import { slugify, uniqueName } from './naming';

describe('slugify', () => {
  // Expected values are written by hand from the transliteration table, not produced by the code under test.
  it.each([
    ['Chat App', 'chat-app'],
    ['ABC 123', 'abc-123'],
    ['Мой проект', 'moy-proekt'],
    ['Чат-приложение', 'chat-prilozhenie'],
    ['Щука, ёж, объём', 'shchuka-ezh-obem'],
    ['Съезд ЫЭЮЯ', 'sezd-yeyuya'],
    ['Привіт, світе!', 'privit-svite'],
    ['Їжак Єнот Ґанок', 'yizhak-yenot-ganok'],
    ["м'ясо", 'myaso'],
    ['м’ясо', 'myaso'],
    ['café', 'caf'],
  ])('"%s" -> "%s"', (name, expected) => {
    expect(slugify(name, 'project')).toBe(expected);
  });

  it('transliterates every letter of the Russian and Ukrainian alphabets, in either case', () => {
    const alphabet = 'абвгґдеєёжзиіїйклмнопрстуфхцчшщъыьэюя';
    const expected = 'abvggdeyeezhziiyiyklmnoprstufkhtschshshchyeyuya';

    expect(slugify(alphabet, 'project')).toBe(expected);
    expect(slugify(alphabet.toUpperCase(), 'project')).toBe(expected);
  });

  it('treats a decomposed "й" ("и" + combining breve) like the precomposed letter', () => {
    expect(slugify('й', 'project')).toBe('y');
  });

  it('collapses runs of hyphens and trims them at both ends', () => {
    expect(slugify('  --Hello___World!!--  ', 'project')).toBe('hello-world');
  });

  it.each([[''], ['   '], ['!!!'], ['日本語'], ['-']])(
    '%j has no usable characters -> fallback',
    (name) => {
      expect(slugify(name, 'project')).toBe('project');
      expect(slugify(name, 'schema')).toBe('schema');
    },
  );

  it('cuts at 60 characters', () => {
    expect(slugify('a'.repeat(70), 'project')).toBe('a'.repeat(60));
  });

  it('does not leave a hyphen at the cut', () => {
    expect(slugify(`${'a'.repeat(59)} bbb`, 'project')).toBe('a'.repeat(59));
  });
});

describe('uniqueName', () => {
  it('returns the base when it is free', () => {
    expect(uniqueName('a', '', new Set())).toBe('a');
  });

  it('adds -2, -3, ... for taken names', () => {
    expect(uniqueName('a', '', new Set(['a']))).toBe('a-2');
    expect(uniqueName('a', '', new Set(['a', 'a-2']))).toBe('a-3');
    expect(
      uniqueName('a', '', new Set(['a', 'a-2', 'a-3', 'a-4', 'a-5', 'a-6', 'a-7', 'a-8', 'a-9'])),
    ).toBe('a-10');
  });

  it('checks base + extension, not the bare base', () => {
    expect(uniqueName('x', '.json', new Set(['x.json']))).toBe('x-2');
    expect(uniqueName('x', '.json', new Set(['x']))).toBe('x');
  });

  it('keeps the whole name within 60 characters with the suffix', () => {
    const base = 'a'.repeat(60);

    expect(uniqueName(base, '', new Set([base]))).toBe(`${'a'.repeat(58)}-2`);
  });

  it('does not leave a hyphen before the suffix', () => {
    const base = `${'a'.repeat(57)}-bb`;

    expect(uniqueName(base, '', new Set([base]))).toBe(`${'a'.repeat(57)}-2`);
  });

  it.each(['con', 'prn', 'aux', 'nul', 'com1', 'com9', 'lpt1', 'lpt9'])(
    'skips the reserved name %s',
    (name) => {
      expect(uniqueName(name, '', new Set())).toBe(`${name}-2`);
      expect(uniqueName(name, '.json', new Set())).toBe(`${name}-2`);
    },
  );

  it('ignores case, and takes the next free suffix after a reserved name', () => {
    expect(uniqueName('CON', '', new Set())).toBe('CON-2');
    expect(uniqueName('con', '', new Set(['con-2']))).toBe('con-3');
  });

  it.each(['console', 'con-app', 'com0', 'com10', 'lpt', 'nulls'])(
    'does not treat %s as reserved',
    (name) => {
      expect(uniqueName(name, '', new Set())).toBe(name);
    },
  );
});
