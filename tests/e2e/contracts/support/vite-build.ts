// SSD-810: `vite build` для спек НФТ, пережидающий чужую сборку. Vite отказывает во второй сборке одного проекта
// («Found another Vite build process», замок по корню, конфигу и режиму): соседний воркер, `npm run check:size` или
// сборка из соседнего терминала. Такой отказ пережидается не дольше WAIT_MS, любой другой — ошибка сразу.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const BUSY = 'Found another Vite build process';
const WAIT_MS = 180_000;

/** Сборка дерева `src` в каталог `out`; stdout сборки (отчёт о размерах). */
export async function viteBuild(src: string, out: string): Promise<string> {
  const vite = join(src, 'node_modules', 'vite', 'bin', 'vite.js');
  const giveUpAt = Date.now() + WAIT_MS;

  for (;;) {
    const result = spawnSync(process.execPath, [vite, 'build', '--outDir', out, '--emptyOutDir'], {
      cwd: src,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    });

    if (result.status === 0) {
      return result.stdout;
    }

    if (!result.stderr.includes(BUSY)) {
      throw new Error(`vite build в ${src}: ${result.status}\n${result.stderr}`);
    }

    if (Date.now() > giveUpAt) {
      throw new Error(
        `vite build в ${src}: ${WAIT_MS / 1000} с идёт чужая сборка этого проекта, не дождались.\n${result.stderr}`,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
