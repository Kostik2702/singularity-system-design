/* global process, console, setTimeout, URL */
// SSD-854: настоящее окно приложения и настоящее падение процесса страницы (SSD-846, src-tauri/src/page_crash.rs).
//
//   node tests/window/page-crash.mjs src-tauri/target/debug/singularity-system-design[.exe]
//
// Отладочная сборка открывает devUrl из tauri.conf.json: скрипт сам отдаёт там крошечную страницу, которая, как
// приложение, подписывается на запрос закрыть окно. Всё наблюдаемое приходит запросами к этому серверу и кодом
// выхода приложения, а не текстом его журнала. Linux: нужен X-сервер (xvfb-run), openbox и wmctrl.
// Выход: 0 - всё как обещано, 1 - проверка не прошла или не смогла дойти до конца.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Числа из page_crash.rs: столько раз за окно времени страница загружается заново.
const RELOADS_PER_WINDOW = 3;
const FALL_WINDOW_MS = 60_000;
// Приложение считает падения по приходу события, а не по нашему kill: запас на доставку.
const FALL_MARGIN_MS = 5_000;

const LIMIT_MS = {
  start: 60_000,
  reload: 15_000,
  answer: 10_000,
  // Отчёт страницы о подписке приходит раньше, чем движок сообщает приложению о конце загрузки.
  settle: 1_000,
  // Столько ждём, чтобы убедиться, что окно осталось после запроса закрыть.
  stays: 2_000,
  // Столько ждём загрузки, которой быть не должно (и не меньше пяти самых долгих настоящих).
  noReload: 8_000,
  exit: 10_000,
  total: 150_000,
};

function pageHtml(page) {
  return `<!doctype html>
<meta charset="utf-8">
<link rel="icon" href="data:,">
<title>SSD-854</title>
<p>SSD-854, загрузка ${page}</p>
<script src="/page.js" data-page="${page}"></script>
`;
}

// Подписка тем же вызовом, что и getCurrentWindow().onCloseRequested из @tauri-apps/api: пока она есть,
// Tauri отказывает закрытию.
const PAGE_SCRIPT = `
const page = document.currentScript.dataset.page;
const report = (kind, text = '') =>
  fetch('/report?' + new URLSearchParams({ kind, page, text }), { cache: 'no-store' });
addEventListener('load', async () => {
  try {
    const tauri = window.__TAURI_INTERNALS__;
    await tauri.invoke('plugin:event|listen', {
      event: 'tauri://close-requested',
      target: { kind: 'Window', label: 'main' },
      handler: tauri.transformCallback(() => report('close')),
    });
    await report('subscribed');
  } catch (error) {
    await report('error', String(error));
  }
});
`;

const started = Date.now();

function stamp() {
  return `${((Date.now() - started) / 1000).toFixed(2).padStart(6)} с`;
}

function say(text) {
  console.log(`[page-crash ${stamp()}] ${text}`);
}

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

function command(file, args, options = {}) {
  const result = spawnSync(file, args, {
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });

  if (result.error) {
    throw new Error(`${file}: ${result.error.message}`);
  }

  return {
    status: result.status,
    out: `${result.stdout}`.trim(),
    error: `${result.stderr}`.trim(),
  };
}

function powershell(script) {
  const args = ['-NoProfile', '-NonInteractive', '-Command'];
  const result = command('powershell.exe', [...args, `$ErrorActionPreference = 'Stop'; ${script}`]);

  if (result.status !== 0) {
    throw new Error(`powershell: ${result.error || result.out}`);
  }

  return result.out;
}

/** The processes under `root`, however deep. */
function descendants(all, root) {
  const found = [];
  const parents = [root];

  while (parents.length > 0) {
    const parent = parents.pop();

    for (const entry of all) {
      if (entry.ppid === parent && entry.pid !== root && !found.includes(entry)) {
        found.push(entry);
        parents.push(entry.pid);
      }
    }
  }

  return found;
}

function killQuietly(pid) {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

const linux = {
  env: (home) => ({
    HOME: home,
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_DATA_HOME: join(home, 'data'),
    XDG_CACHE_HOME: join(home, 'cache'),
  }),
  async prepare(env) {
    if (!process.env.DISPLAY) {
      throw new Error('нет DISPLAY: запускать под xvfb-run');
    }

    // Без оконного менеджера запрос «закрыть окно» некому передать приложению.
    const manager = spawn('openbox', [], { env, stdio: 'ignore' });

    manager.on('error', (error) => say(`openbox не запустился: ${error.message}`));
    this.manager = manager;

    for (let left = 100; command('wmctrl', ['-m']).status !== 0; left -= 1) {
      if (left === 0) {
        throw new Error('оконный менеджер не отозвался на wmctrl -m');
      }

      await sleep(100);
    }
  },
  processes() {
    return readdirSync('/proc')
      .filter((name) => /^\d+$/.test(name))
      .flatMap((name) => {
        try {
          const stat = readFileSync(`/proc/${name}/stat`, 'utf8');
          // The command in brackets may itself hold spaces and brackets.
          const [state, ppid] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');

          if (state === 'Z') {
            return [];
          }

          const argv = readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').filter(Boolean);

          return [{ pid: Number(name), ppid: Number(ppid), argv, line: argv.join(' ') }];
        } catch {
          return [];
        }
      });
  },
  isPage: (entry) => basename(entry.argv[0] ?? '') === 'WebKitWebProcess',
  kill: (pid) => process.kill(pid, 'SIGKILL'),
  windows(pid) {
    return command('wmctrl', ['-l', '-p'])
      .out.split('\n')
      .filter((line) => Number(line.split(/\s+/)[2]) === pid)
      .map((line) => line.split(/\s+/)[0]);
  },
  requestClose(pid) {
    const [window] = this.windows(pid);

    if (window === undefined) {
      throw new Error(`wmctrl не видит окна процесса ${pid}`);
    }

    // _NET_CLOSE_WINDOW: the window manager sends WM_DELETE_WINDOW, the client is not killed.
    const result = command('wmctrl', ['-i', '-c', window]);

    if (result.status !== 0) {
      throw new Error(`wmctrl -i -c ${window}: ${result.error}`);
    }

    return `wmctrl -ic ${window}`;
  },
  cleanup(app, seen) {
    // The app leads its own group (`detached`), its WebKit processes are in it.
    if (app !== undefined) {
      killQuietly(-app);
    }

    seen.forEach(killQuietly);
    this.manager?.kill('SIGKILL');
  },
};

const windows = {
  // The known folders of Windows may not follow these variables; the runner is thrown away after the job.
  env: (home) => ({ APPDATA: join(home, 'roaming'), LOCALAPPDATA: join(home, 'local') }),
  async prepare() {
    this.processes();
  },
  processes() {
    const json = powershell(
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress',
    );

    return JSON.parse(json).map((entry) => ({
      pid: entry.ProcessId,
      ppid: entry.ParentProcessId,
      name: entry.Name,
      line: entry.CommandLine ?? entry.Name,
    }));
  },
  isPage: (entry) =>
    entry.name.toLowerCase() === 'msedgewebview2.exe' && entry.line.includes('--type=renderer'),
  kill(pid) {
    const result = command('taskkill', ['/F', '/PID', String(pid)]);

    if (result.status !== 0) {
      throw new Error(`taskkill ${pid}: ${result.error || result.out}`);
    }
  },
  windows(pid) {
    const handle = powershell(`(Get-Process -Id ${pid}).MainWindowHandle`);

    return handle === '0' || handle === '' ? [] : [handle];
  },
  requestClose(pid) {
    // WM_CLOSE to the main window of the process.
    const out = powershell(
      `$p = Get-Process -Id ${pid}; "handle=$($p.MainWindowHandle) title=$($p.MainWindowTitle)"; "sent=$($p.CloseMainWindow())"`,
    );

    if (!out.endsWith('sent=True')) {
      throw new Error(`CloseMainWindow не отправил запрос: ${out}`);
    }

    return `CloseMainWindow (${out.replace(/\s+/g, ' ')})`;
  },
  cleanup(app, seen, exe) {
    if (app !== undefined) {
      spawnSync('taskkill', ['/T', '/F', '/PID', String(app)]);
    }

    // The engine's processes can outlive an app that has already exited; they name it on the command line.
    for (const entry of this.processes()) {
      const ours = entry.line.includes(`--webview-exe-name=${exe}`);

      if (ours || (seen.has(entry.pid) && entry.name.toLowerCase() === 'msedgewebview2.exe')) {
        spawnSync('taskkill', ['/F', '/PID', String(entry.pid)]);
      }
    }
  },
};

const PLATFORMS = { linux, win32: windows };

class Failed extends Error {}

async function main() {
  const platform = PLATFORMS[process.platform];

  if (!platform) {
    throw new Error(`нет проверки для ${process.platform}: только Linux и Windows`);
  }

  if (!process.argv[2]) {
    throw new Error('аргумент: путь к отладочной сборке приложения');
  }

  const binary = resolve(process.argv[2]);
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const config = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const port = Number(new URL(config.build.devUrl).port);

  say(`node ${process.version}, ${process.platform}, приложение ${binary}`);

  const requests = [];
  let loads = 0;
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const send = (type, body) => {
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
      response.end(body);
    };

    const note = (kind, page, text = '') => {
      requests.push({ at: Date.now(), kind, page, text });
      say(`  сервер: ${kind}, загрузка ${page}${text && `: ${text}`}`);
    };

    if (url.pathname === '/') {
      loads += 1;
      note('load', loads);
      send('text/html; charset=utf-8', pageHtml(loads));
    } else if (url.pathname === '/page.js') {
      send('text/javascript; charset=utf-8', PAGE_SCRIPT);
    } else if (url.pathname === '/report') {
      const query = url.searchParams;

      note(query.get('kind'), Number(query.get('page')), query.get('text') ?? '');
      send('text/plain', '');
    } else {
      response.writeHead(404).end();
    }
  });

  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, done);
  });
  say(`сервер страницы на порту ${port}`);

  const home = mkdtempSync(join(tmpdir(), 'ssd854-'));
  const env = { ...process.env, ...platform.env(home) };
  // Every process seen under the app, for the cleanup.
  const seen = new Set();
  const output = [];
  let app;
  let exit;
  let cleaned = false;

  const cleanup = () => {
    if (cleaned) {
      return;
    }

    cleaned = true;

    try {
      platform.cleanup(app?.pid, seen, basename(binary));
    } catch (error) {
      say(`уборка не удалась: ${error.message}`);
    }

    try {
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (error) {
      say(`временная папка не удалена: ${error.message}`);
    }
  };

  const children = () => {
    const found = descendants(platform.processes(), app.pid);

    found.forEach((entry) => seen.add(entry.pid));

    return found;
  };

  const diagnose = () => {
    console.log('--- вывод приложения ---');
    console.log(output.join('').slice(-20_000) || '(пусто)');
    console.log('--- запросы к серверу ---');

    for (const request of requests) {
      console.log(
        `${((request.at - started) / 1000).toFixed(2)} с ${request.kind} загрузка ${request.page} ${request.text}`,
      );
    }

    console.log('--- процессы приложения ---');

    try {
      console.log(
        `приложение ${app?.pid}: ${exit ? `вышло, ${JSON.stringify(exit)}` : 'работает'}`,
      );

      for (const entry of app ? children() : []) {
        console.log(`${entry.pid} <- ${entry.ppid} ${entry.line.slice(0, 200)}`);
      }

      console.log(`окна: ${JSON.stringify(app && !exit ? platform.windows(app.pid) : [])}`);
    } catch (error) {
      console.log(`список не получен: ${error.message}`);
    }
  };

  process.on('exit', cleanup);

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => process.exit(1));
  }

  const watchdog = setTimeout(() => {
    say(`КРАСНОЕ: весь прогон не уложился в ${LIMIT_MS.total / 1000} с`);
    diagnose();
    process.exit(1);
  }, LIMIT_MS.total);

  let step = 'запуск';
  const fail = (text) => {
    throw new Failed(`шаг ${step}: ${text}`);
  };

  const alive = () => {
    if (exit) {
      fail(`приложение завершилось (${JSON.stringify(exit)}), а должно работать`);
    }
  };

  /** Polls until `find` gives something; the app must stay up meanwhile. */
  const until = async (find, ms, what) => {
    const deadline = Date.now() + ms;

    for (;;) {
      const found = find();

      if (found) {
        return found;
      }

      const error = requests.find((request) => request.kind === 'error');

      if (error) {
        fail(`страница не смогла подписаться: ${error.text}`);
      }

      alive();

      if (Date.now() > deadline) {
        fail(`за ${ms / 1000} с не дождались: ${what}`);
      }

      await sleep(50);
    }
  };

  const subscribedAfter = (load) =>
    requests.find((request) => request.kind === 'subscribed' && request.page > load);
  const windowStays = async () => {
    await sleep(LIMIT_MS.stays);
    alive();

    if (platform.windows(app.pid).length === 0) {
      fail('процесс жив, а окна нет');
    }
  };

  /** A request to close while the page lives: it reaches the page, the window and the process stay. */
  const askLivePage = async () => {
    const from = requests.length;

    say(`запрос закрыть окно: ${platform.requestClose(app.pid)}`);
    await until(
      () =>
        requests.slice(from).find((request) => request.kind === 'close' && request.page === loads),
      LIMIT_MS.answer,
      'запрос закрыть дошёл до страницы',
    );
    await windowStays();
    say('страница получила запрос, окно и процесс живы');
  };

  /** Kills the process of the page and says when. */
  const fell = async (number) => {
    const pages = await until(
      () => {
        const found = children().filter(platform.isPage);

        return found.length > 0 && found;
      },
      LIMIT_MS.answer,
      'процесс страницы среди потомков приложения',
    );
    const at = Date.now();

    pages.forEach((entry) => platform.kill(entry.pid));
    const done = Date.now();

    say(`падение ${number}: убиты процессы страницы ${pages.map((entry) => entry.pid).join(', ')}`);

    return { at, done };
  };

  let slowest = 0;
  const fellAndCameBack = async (number) => {
    const before = loads;
    const fall = await fell(number);
    const page = await until(
      () => subscribedAfter(before),
      LIMIT_MS.reload,
      'страница загружена и подписалась снова',
    );
    const load = requests.find((request) => request.kind === 'load' && request.page === page.page);

    slowest = Math.max(slowest, load.at - fall.at);
    say(
      `ЗАМЕР падение ${number}: загрузка через ${load.at - fall.at} мс, подписка через ${page.at - fall.at} мс ` +
        `(сам kill занял ${fall.done - fall.at} мс)`,
    );
    await sleep(LIMIT_MS.settle);

    return fall;
  };

  try {
    await platform.prepare(env);
    app = spawn(binary, [], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    app.stdout.on('data', (chunk) => output.push(String(chunk)));
    app.stderr.on('data', (chunk) => output.push(String(chunk)));
    app.on('error', (error) => {
      exit = { error: error.message };
    });
    app.on('exit', (code, signal) => {
      exit = { code, signal };
    });
    say(`приложение запущено, pid ${app.pid}`);

    step = 'а (живая страница держит окно)';
    say(`шаг ${step}`);
    await until(() => subscribedAfter(0), LIMIT_MS.start, 'страница загружена и подписалась');
    await sleep(LIMIT_MS.settle);
    await askLivePage();

    step = 'б (после падения страница загружена заново)';
    say(`шаг ${step}`);
    const first = await fellAndCameBack(1);

    step = 'в (загруженная заново страница держит окно)';
    say(`шаг ${step}`);
    await askLivePage();

    step = 'г (четвёртое падение за минуту не загружает страницу)';
    say(`шаг ${step}`);

    for (let number = 2; number <= RELOADS_PER_WINDOW; number += 1) {
      await fellAndCameBack(number);
    }

    const loadsBefore = loads;
    const last = await fell(RELOADS_PER_WINDOW + 1);
    const span = last.done - first.at;

    say(`ЗАМЕР от первого падения до четвёртого ${span} мс`);

    if (span > FALL_WINDOW_MS - FALL_MARGIN_MS) {
      fail(
        `прогон слишком медленный: ${span} мс не укладываются в окно ${FALL_WINDOW_MS} мс с запасом, ` +
          'четвёртое падение проверить нечем (это не дефект приложения)',
      );
    }

    const quiet = Math.max(LIMIT_MS.noReload, 5 * slowest);

    await sleep(quiet);
    alive();

    if (loads !== loadsBefore) {
      fail(`после четвёртого падения за минуту страница загружена снова (${loads})`);
    }

    say(`за ${quiet} мс загрузки не было, процесс приложения жив`);

    step = 'д (первый запрос закрывает окно без страницы)';
    say(`шаг ${step}`);
    const asked = Date.now();

    say(`запрос закрыть окно: ${platform.requestClose(app.pid)}`);

    while (!exit && Date.now() - asked < LIMIT_MS.exit) {
      await sleep(50);
    }

    if (!exit) {
      fail(`приложение не завершилось за ${LIMIT_MS.exit / 1000} с после запроса закрыть`);
    }

    if (exit.code !== 0) {
      fail(`приложение завершилось не с кодом 0: ${JSON.stringify(exit)}`);
    }

    say(`ЗАМЕР приложение завершилось само с кодом 0 через ${Date.now() - asked} мс`);
    say('ЗЕЛЁНОЕ: все пять шагов прошли');
  } catch (error) {
    say(`КРАСНОЕ: ${error instanceof Failed ? error.message : `шаг ${step}: ${error.stack}`}`);
    diagnose();
    process.exitCode = 1;
  } finally {
    cleanup();
    server.closeAllConnections();
    server.close();
    // The watchdog alone would hold the process.
    watchdog.unref();
  }
}

await main();
