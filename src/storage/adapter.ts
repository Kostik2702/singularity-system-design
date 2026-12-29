/** Orders names by UTF-16 code units (`a < b`), the order `StorageAdapter.list` promises. */
export const compareCodeUnits = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
};

/**
 * Pure path join shared by implementations: empty parts are skipped, runs of
 * '/' collapse to one, a trailing '/' is dropped, and only the leading slashes
 * of the FIRST non-empty part are kept: one '/' makes the result absolute,
 * exactly two ('//server/share', a Windows network path with its backslashes
 * already turned into '/') are kept as two. Three or more are a plain POSIX
 * absolute path and give one; a bare '//' is the root '/'. Leading slashes of
 * later parts mean nothing. '.' and '..' are not interpreted. No parts, or only
 * empty ones, give ''.
 */
export function joinPath(...parts: string[]): string {
  const nonEmpty = parts.filter((part) => part !== '');
  const first = nonEmpty[0];

  if (first === undefined) {
    return '';
  }

  const body = nonEmpty
    .join('/')
    .split('/')
    .filter((segment) => segment !== '')
    .join('/');

  if (!first.startsWith('/')) {
    return body;
  }

  const network = first.startsWith('//') && !first.startsWith('///');

  return `${network && body !== '' ? '//' : '/'}${body}`;
}
