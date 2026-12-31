// The storage of the window: changes and refusals come between its calls, the journal hears them all.
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { StorageError } from '@/storage/errors';
import type { Journal } from './journal';

/** Refused before the call is made, or made and answered with an error. */
export type Refusal = 'before' | 'after';

/** Asked before every call; may change the file. */
export type Meddle = (call: string) => Promise<Refusal | null>;

type Method = (...args: unknown[]) => Promise<unknown>;

interface Call {
  key: string;
  path: string;
  rest: unknown[];
}

interface Watched {
  inner: StorageAdapter;
  journal: Journal;
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

function refuse(path: string): never {
  throw new StorageError('io', 'refused', { path });
}

async function textAt(inner: StorageAdapter, path: string): Promise<string | null> {
  const isThere = await inner.exists(path);

  return isThere ? decoder.decode(await inner.readBytes(path)) : null;
}

async function writeWatched(
  { inner, journal }: Watched,
  { path, rest }: Call,
  refusal: Refusal | null,
): Promise<void> {
  const text = rest[0] as string;

  if (refusal === 'before') {
    journal.noteAttempt(text);
    refuse(path);
  }

  journal.noteWrite(await textAt(inner, path), text);
  await inner.writeText(path, text);

  if (refusal === 'after') {
    journal.noteAttempt(text);
    refuse(path);
  }

  journal.noteConfirmed(text);
}

/** What is told before the call is made. */
async function noteAsked({ inner, journal }: Watched, call: Call, refusal: Refusal | null) {
  const isRefused = refusal === 'before';
  const isFile = call.path === journal.file.path;

  if (isFile && call.key === 'fileMark') {
    journal.noteMark(refusal !== null);
  }

  if (isFile && call.key === 'readText' && !isRefused) {
    journal.lastRead = await textAt(inner, call.path);
  }

  if (call.key === 'writeBytes' && !isRefused) {
    journal.noteCopy(decoder.decode(call.rest[0] as Uint8Array));
  }
}

/** What is told once the answer is there. */
function noteAnswer({ journal }: Watched, call: Call, answer: unknown): void {
  if (call.key !== 'readBytes') {
    return;
  }

  const content = decoder.decode(answer as Uint8Array);

  if (call.path === journal.file.path) {
    journal.noteRead(content);
  } else if (call.path.endsWith('.bak.json')) {
    journal.noteCopyTaken(content);
  }
}

export function watchStorage(watched: Watched, meddle: Meddle): StorageAdapter {
  const { inner, journal } = watched;

  return new Proxy(inner, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;

      if (typeof value !== 'function') {
        return value;
      }

      const method = (value as Method).bind(target);

      if (key === 'join' || key === 'fileId') {
        return method;
      }

      return async (path: string, ...rest: unknown[]) => {
        const call: Call = { key: String(key), path, rest };
        const refusal = await meddle(`${call.key} ${path}`);

        if (path === journal.file.path && key === 'writeText') {
          return writeWatched(watched, call, refusal);
        }

        await noteAsked(watched, call, refusal);

        if (refusal === 'before') {
          refuse(path);
        }

        const answer = await method(path, ...rest);

        if (refusal === 'after') {
          refuse(path);
        }

        noteAnswer(watched, call, answer);

        return answer;
      };
    },
  });
}
