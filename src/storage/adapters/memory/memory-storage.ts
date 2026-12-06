import { joinPath } from '../../adapter';
import type { StorageAdapter, StorageEntry } from '../../adapter';
import { StorageError } from '../../errors';

type Node = { kind: 'dir' } | { kind: 'file'; bytes: Uint8Array };

function segmentsOf(path: string): string[] {
  return path.split('/').filter((segment) => segment !== '');
}

export class MemoryStorage implements StorageAdapter {
  // Keyed by normalised path ('/a/b'); the root '/' is an implicit directory.
  private readonly nodes = new Map<string, Node>();
  private failNext = false;
  private delayMs: number;

  constructor(options: { delayMs?: number } = {}) {
    this.delayMs = options.delayMs ?? 0;
  }

  /** Test helper: the next writeText/writeBytes rejects with `io` and changes nothing. */
  failNextWrite(): void {
    this.failNext = true;
  }

  /** Test helper: every following operation starts executing after `ms` of timer time. */
  setDelay(ms: number): void {
    this.delayMs = ms;
  }

  async readText(path: string): Promise<string> {
    await this.pause();
    const node = this.nodes.get(this.key(path));
    if (node === undefined) throw new StorageError('not_found', `No such file: ${path}`, { path });
    if (node.kind === 'dir') throw new StorageError('io', `Is a directory: ${path}`, { path });
    return new TextDecoder().decode(node.bytes);
  }

  async writeText(path: string, text: string): Promise<void> {
    await this.pause();
    this.write(path, new TextEncoder().encode(text));
  }

  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    await this.pause();
    this.write(path, bytes.slice());
  }

  async exists(path: string): Promise<boolean> {
    await this.pause();
    const key = this.key(path);
    return key === '/' || this.nodes.has(key);
  }

  async list(dir: string): Promise<StorageEntry[]> {
    await this.pause();
    const key = this.key(dir);
    this.expectDir(key, dir);
    const prefix = key === '/' ? '/' : `${key}/`;
    const entries: StorageEntry[] = [];
    for (const [nodeKey, node] of this.nodes) {
      if (!nodeKey.startsWith(prefix)) continue;
      const name = nodeKey.slice(prefix.length);
      if (name !== '' && !name.includes('/')) entries.push({ name, kind: node.kind });
    }
    return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  async mkdir(dir: string): Promise<void> {
    await this.pause();
    const segments = segmentsOf(dir);
    let key = '';
    segments.forEach((segment, index) => {
      key += `/${segment}`;
      const node = this.nodes.get(key);
      if (node === undefined) {
        this.nodes.set(key, { kind: 'dir' });
      } else if (node.kind === 'file') {
        const isTarget = index === segments.length - 1;
        throw new StorageError(
          isTarget ? 'already_exists' : 'not_a_directory',
          isTarget ? `A file already exists at ${dir}` : `Not a directory: ${key}`,
          { path: dir },
        );
      }
    });
  }

  async remove(path: string): Promise<void> {
    await this.pause();
    const key = this.key(path);
    if (key === '/') throw new StorageError('io', 'Cannot remove the root', { path });
    if (!this.nodes.has(key))
      throw new StorageError('not_found', `No such path: ${path}`, { path });
    const prefix = `${key}/`;
    for (const nodeKey of [...this.nodes.keys()]) {
      if (nodeKey === key || nodeKey.startsWith(prefix)) this.nodes.delete(nodeKey);
    }
  }

  join(...parts: string[]): string {
    return joinPath(...parts);
  }

  private key(path: string): string {
    return `/${segmentsOf(path).join('/')}`;
  }

  private async pause(): Promise<void> {
    if (this.delayMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, this.delayMs));
  }

  private expectDir(key: string, path: string): void {
    if (key === '/') return;
    const node = this.nodes.get(key);
    if (node === undefined)
      throw new StorageError('not_found', `No such directory: ${path}`, { path });
    if (node.kind === 'file')
      throw new StorageError('not_a_directory', `Not a directory: ${path}`, { path });
  }

  private write(path: string, bytes: Uint8Array): void {
    if (this.failNext) {
      this.failNext = false;
      throw new StorageError('io', `Injected write failure: ${path}`, { path });
    }
    const key = this.key(path);
    if (key === '/') throw new StorageError('io', 'Cannot write to the root', { path });
    const existing = this.nodes.get(key);
    if (existing?.kind === 'dir') throw new StorageError('io', `Is a directory: ${path}`, { path });
    const segments = segmentsOf(path);
    let ancestor = '';
    for (const segment of segments.slice(0, -1)) {
      ancestor += `/${segment}`;
      const node = this.nodes.get(ancestor);
      if (node === undefined)
        throw new StorageError('not_found', `Parent directory missing: ${path}`, { path });
      if (node.kind === 'file')
        throw new StorageError('not_a_directory', `Not a directory: ${ancestor}`, { path });
    }
    this.nodes.set(key, { kind: 'file', bytes });
  }
}
