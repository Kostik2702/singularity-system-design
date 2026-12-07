import { describe, expect, it } from 'vitest';
import { joinPath } from './adapter';

describe('joinPath', () => {
  it.each<[string, string[], string]>([
    ['no parts', [], ''],
    ['only empty parts', ['', '', ''], ''],
    ['relative', ['a', 'b'], 'a/b'],
    ['absolute', ['/a', 'b'], '/a/b'],
    ['the root alone', ['/'], '/'],
    ['empty parts skipped', ['', '/a', '', 'b', ''], '/a/b'],
    ['runs of slashes collapse', ['/a//b', 'c///d'], '/a/b/c/d'],
    ['trailing slash dropped', ['/a/b/', 'c/'], '/a/b/c'],
    ['a single leading slash stays single', ['/a'], '/a'],
    ['drive path', ['C:/x', 'y'], 'C:/x/y'],
    ['dot kept verbatim', ['/a', '.', 'b'], '/a/./b'],
    ['dot-dot kept verbatim', ['a', '..', 'b'], 'a/../b'],
  ])('%s', (_name, parts, expected) => {
    expect(joinPath(...parts)).toBe(expected);
  });

  describe('network (UNC) paths', () => {
    it('keeps the two leading slashes of the first part', () => {
      expect(joinPath('//server/share', 'a')).toBe('//server/share/a');
      expect(joinPath('//server/share/')).toBe('//server/share');
      expect(joinPath('', '//server/share', 'a', 'b.json')).toBe('//server/share/a/b.json');
    });

    it('still collapses repeated slashes after the prefix', () => {
      expect(joinPath('//server//share', '/a//b/')).toBe('//server/share/a/b');
    });

    it('treats the result of the picker conversion as network path', () => {
      expect(joinPath('\\\\server\\share\\proj'.replaceAll('\\', '/'), 'schemas')).toBe(
        '//server/share/proj/schemas',
      );
    });

    it('keeps //server without a share', () => {
      expect(joinPath('//server')).toBe('//server');
      expect(joinPath('//server', 'share')).toBe('//server/share');
    });

    it('treats three or more leading slashes as a plain absolute path', () => {
      expect(joinPath('///x', 'a')).toBe('/x/a');
      expect(joinPath('////x')).toBe('/x');
    });

    it('treats a bare // as the root', () => {
      expect(joinPath('//')).toBe('/');
      expect(joinPath('//', '')).toBe('/');
    });

    it('ignores leading slashes of later parts', () => {
      expect(joinPath('a', '//b')).toBe('a/b');
      expect(joinPath('/a', '//b')).toBe('/a/b');
    });
  });
});
