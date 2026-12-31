// The storage of the window: every call is numbered and logged, may fail and may be preceded by an act.
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { StorageError } from '@/storage/errors';
import type { LoggedOp } from '@tests/storage/stale-project/support';

/** The storage of the window: every call is numbered and logged, may fail and may be preceded by an act. */
export class Calls {
  log: string[] = [];
  /** Asked before every call; `true` makes it fail with `io`. */
  fails: ((entry: string, at: number) => boolean) | null = null;
  /** What the window wrote over or removed in the contracts files: the bytes that lay there. */
  over: Uint8Array[] = [];
  private acts: { entry: string; act: () => unknown }[] = [];

  /** Once, right before the next such call. */
  before(op: LoggedOp, file: string, act: () => unknown): void {
    this.acts.push({ entry: `${op} ${file}`, act });
  }
  /** The next such call fails, those after it do not. */
  failNext(op: LoggedOp, file: string): void {
    this.before(op, file, () => {
      throw new StorageError('io', `broken ${op} ${file}`, { path: file });
    });
  }
  wrap(inner: StorageAdapter, dir: string): StorageAdapter {
    return new Proxy(inner, {
      get: (target, key) => {
        const value = Reflect.get(target, key) as unknown;

        if (typeof value !== 'function') {
          return value;
        }

        const method = value as (...args: unknown[]) => unknown;

        if (key === 'join' || key === 'fileId') {
          return method.bind(target);
        }

        return async (file: string, ...rest: unknown[]) => {
          const name = file.startsWith(`${dir}/`) ? file.slice(dir.length + 1) : '.';
          const entry = `${String(key)} ${name.replace(/\d{8}T\d{6}Z(-\d+)?/, '<time>')}`;

          this.log.push(entry);
          const at = this.acts.findIndex((act) => act.entry === entry);

          if (at >= 0) {
            await this.acts.splice(at, 1)[0]!.act();
          }

          if (this.fails?.(entry, this.log.length)) {
            throw new StorageError('io', `broken ${entry}`, { path: file });
          }

          const isErasing = /^(writeText|remove) .*\.contracts\.json$/.test(entry);
          const lay = isErasing ? await inner.readBytes(file).catch(() => null) : null;
          const done: unknown = await method.call(target, file, ...rest);

          if (lay !== null) {
            this.over.push(lay);
          }

          return done;
        };
      },
    });
  }
}
