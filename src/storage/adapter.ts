/** Orders names by UTF-16 code units (`a < b`), the order `StorageAdapter.list` promises. */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
}

/**
 * Pure path join: `.` and `..` are not interpreted. Only the first non-empty part can make the
 * result absolute, and `//` there is kept for a Windows network path. See docs/code/storage.md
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
