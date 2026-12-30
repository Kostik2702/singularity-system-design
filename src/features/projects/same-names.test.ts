import { describe, expect, it } from 'vitest';
import { folderName, nameKey, repeatedNameKeys, splitFolderName } from './same-names';

describe('repeatedNameKeys', () => {
  it('all names unique: nothing repeated', () => {
    expect(repeatedNameKeys(['A', 'B', 'C']).size).toBe(0);
    expect(repeatedNameKeys([]).size).toBe(0);
  });

  it('a pair is repeated; three of a kind are one key', () => {
    expect([...repeatedNameKeys(['Shop', 'Other', 'Shop'])]).toEqual(['shop']);
    expect([...repeatedNameKeys(['Shop', 'Shop', 'Shop'])]).toEqual(['shop']);
  });

  it('ignores case and edge spaces', () => {
    const repeated = repeatedNameKeys(['Shop', 'shop ', '  SHOP', 'Shops']);

    expect(repeated.has(nameKey('Shop'))).toBe(true);
    expect(repeated.has(nameKey('Shops'))).toBe(false);
  });

  it('keeps inner spaces significant', () => {
    expect(repeatedNameKeys(['My shop', 'My  shop']).size).toBe(0);
  });
});

describe('folderName', () => {
  it('takes the last segment for both separators', () => {
    expect(folderName('/projects/shop-2')).toBe('shop-2');
    expect(folderName('C:\\Users\\me\\projects\\shop')).toBe('shop');
  });

  it('ignores trailing separators and falls back to the input', () => {
    expect(folderName('/projects/shop/')).toBe('shop');
    expect(folderName('/')).toBe('/');
  });
});

describe('splitFolderName', () => {
  it('empty name: both parts empty', () => {
    expect(splitFolderName('')).toEqual({ head: '', tail: '' });
  });

  it('shorter than the tail: no head', () => {
    expect(splitFolderName('shop-2')).toEqual({ head: '', tail: 'shop-2' });
  });

  it('exactly the tail length: no head', () => {
    expect(splitFolderName('12345678')).toEqual({ head: '', tail: '12345678' });
  });

  it('longer than the tail: the last 8 characters are the tail', () => {
    expect(splitFolderName('very-long-folder-3')).toEqual({ head: 'very-long-', tail: 'folder-3' });
    expect(splitFolderName('123456789')).toEqual({ head: '1', tail: '23456789' });
  });

  it('never splits a surrogate pair', () => {
    const name = `ab${'\u{1F600}'.repeat(8)}`;
    const { head, tail } = splitFolderName(name);

    expect(head + tail).toBe(name);
    expect(Array.from(tail)).toHaveLength(8);
  });
});
