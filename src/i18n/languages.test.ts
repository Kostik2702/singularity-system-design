import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import { LANGUAGES, LANGUAGE_NAMES, isLanguage } from './languages';

describe('languages', () => {
  it('isLanguage accepts exactly the supported codes', () => {
    for (const code of LANGUAGES) {
      expect(isLanguage(code)).toBe(true);
    }

    for (const other of ['de', 'EN', 'en-US', '', 'qps', null, undefined]) {
      expect(isLanguage(other)).toBe(false);
    }
  });

  it('every language has its own name and nothing else has', () => {
    expect(Object.keys(LANGUAGE_NAMES).sort()).toEqual([...LANGUAGES].sort());
    expect(LANGUAGE_NAMES.en).toBe('English');
  });

  it('keeps the shared labels in common.*', () => {
    expect(en.common).toHaveProperty('backToProjects');
    expect(en.common).toHaveProperty('changeFolder');
    expect(en.common).not.toHaveProperty('back');
  });
});
