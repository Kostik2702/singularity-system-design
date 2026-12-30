// Vite refuses a second build of one project (a lock on root, config and mode): another worker, check:size or a
// terminal. Only that refusal is waited out, up to WAIT_MS.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const BUSY = 'Found another Vite build process';
const WAIT_MS = 180_000;

/** Returns the stdout of the build, which holds the size report */
export async function viteBuild(source: string, out: string): Promise<string> {
  const vite = join(source, 'node_modules', 'vite', 'bin', 'vite.js');
  const giveUpAt = Date.now() + WAIT_MS;

  for (;;) {
    const result = spawnSync(process.execPath, [vite, 'build', '--outDir', out, '--emptyOutDir'], {
      cwd: source,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    });

    if (result.status === 0) {
      return result.stdout;
    }

    if (!result.stderr.includes(BUSY)) {
      throw new Error(`vite build in ${source}: ${result.status}\n${result.stderr}`);
    }

    if (Date.now() > giveUpAt) {
      throw new Error(
        `vite build in ${source}: gave up after ${WAIT_MS / 1000} s waiting for another build of this project.\n${result.stderr}`,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
