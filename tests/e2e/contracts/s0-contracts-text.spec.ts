import { execSync } from 'node:child_process';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { buildPerf500C, sha256 } from '../../fixtures/performance/generate-contracts-s0';
import { tid } from '../editor/support';

// S0 (SSD-459), замеры 3 и 4 из epic-plan.md «S0. Замер на текущем коде»: разбор текста C в странице
// (оценка «входа с чтением», NFR-04, Р-13) и сериализация C нынешним эмиттером без порций
// (NFR-21б, Р-02), оба при замедлении CPU ×4 после калибровки. Продукт не меняется. Спека НЕ сторож:
// она печатает числа (строки «S0 …») и проверяет только, что замер был про то, про что заявлен.
// Текст C живёт только в странице: `?storage=session` не используется (квота sessionStorage, Р-05).
// Методика и калибровка — копия performance.spec.ts:140-147, 258-363, 405-440 (общий модуль тестер не
// заводит: owns S0 — только s0-*.spec.ts).

test.use({ locale: 'en-US' });

const WARMUP = 1;
const SAMPLES = 5;
const RUNS = WARMUP + SAMPLES;
const TARGET_RATE = 4;
const REFERENCE_MS = 87;
const MAX_RATE = 12;
/** Порог-развилка Р-02 (NFR-21б) и вход с чтением (NFR-04), мс. */
const FORK_SERIALIZE_MS = 50;
const FORK_READ_MS = 400;

const SIM = Number(process.env.PERF_SIM_SLOWDOWN ?? 1);
if (!Number.isFinite(SIM) || SIM < 1) throw new Error('PERF_SIM_SLOWDOWN: число не меньше 1');

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};
function pooledMedian(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const h = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[h - 1]! + s[h]!) / 2 : s[h]!;
}

type Machine = { referenceMs: number; chosen: number; applied: number; stretch: number };

function speedProbe(): number {
  const t0 = performance.now();
  let acc = 0;
  for (let round = 0; round < 5; round++) {
    const items: { id: number; name: string; x: number; y: number; tags: string[] }[] = [];
    for (let i = 0; i < 12000; i++)
      items.push({
        id: i,
        name: `node-${(i * 7919) % 10007}`,
        x: (i * 31) % 997,
        y: (i * 17) % 991,
        tags: ['a', 'b', String(i % 13)],
      });
    items.sort((a, b) => a.x - b.x || a.name.localeCompare(b.name));
    const copy = JSON.parse(JSON.stringify(items.slice(0, 4000))) as typeof items;
    for (const it of copy) acc += it.tags.join('|').length + it.name.length;
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:-5000px;top:0;width:900px;contain:layout;';
    document.body.appendChild(box);
    const els: HTMLElement[] = [];
    for (let i = 0; i < 400; i++) {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;left:${(i % 20) * 40}px;top:${Math.floor(i / 20) * 24}px;padding:2px;border:1px solid #888;`;
      el.textContent = `Service ${i} ${acc % 7}`;
      box.appendChild(el);
      els.push(el);
    }
    for (let r = 0; r < 120; r++) {
      const el = els[(r * 37) % els.length]!;
      el.style.width = `${30 + (r % 9)}px`;
      acc += el.getBoundingClientRect().width;
    }
    box.remove();
  }
  return performance.now() - t0 + (acc < 0 ? 1 : 0);
}

async function calibrate(page: Page, cdp: CDPSession): Promise<Machine> {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SIM });
  await page.evaluate(speedProbe);
  const runs: number[] = [];
  for (let i = 0; i < 5; i++) runs.push(await page.evaluate(speedProbe));
  const referenceMs = median(runs);
  const chosen = Math.min(Math.max((TARGET_RATE * REFERENCE_MS) / referenceMs, 1), MAX_RATE);
  const applied = SIM * chosen;
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: applied });
  const stretch = Math.max((chosen * referenceMs) / (TARGET_RATE * REFERENCE_MS), 1);
  console.log(
    `S0 calibration runs=${JSON.stringify(runs.map((r) => Math.round(r)))} ref=${Math.round(referenceMs)}ms chosen=${chosen.toFixed(2)} applied=${applied.toFixed(2)} stretch=${stretch.toFixed(2)}`,
  );
  return { referenceMs, chosen, applied, stretch };
}

/** Нагрузка машины рядом с серией: параллельно работают другие прогоны, цифры без неё не читаются. */
function machineLoad(tag: string): void {
  const sh = (cmd: string): string => execSync(cmd, { encoding: 'utf8' }).trim();
  console.log(`S0LOAD ${tag} | ${sh('uptime')}`);
  console.log(
    `S0LOAD ${tag} top5 | ${sh('ps -Ao pcpu,comm -r | head -6 | tail -5').replace(/\s*\n\s*/g, ' ; ')}`,
  );
}

const settle = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

async function collectGarbage(cdp: CDPSession): Promise<void> {
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');
}

type Win = Window & {
  __c?: string;
  __bytes?: Uint8Array;
  __obj?: unknown;
  __replica?: (obj: unknown) => string;
  __serializeSchema?: (schema: unknown) => string;
  __long?: number[];
  __obs?: PerformanceObserver;
};

async function startLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Win;
    w.__long = [];
    w.__obs?.disconnect();
    w.__obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__long!.push(e.duration);
    });
    w.__obs.observe({ type: 'longtask', buffered: false });
  });
}

async function stopLongTasks(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const w = window as unknown as Win;
    w.__obs?.takeRecords();
    w.__obs?.disconnect();
    return w.__long ?? [];
  });
}

/**
 * Копия приватных помощников эмиттера `src/storage/serialization/serialize.ts:18-86` (record, arrayOf,
 * emitMembers, emitArray, emitAny) и сборка `serializeContracts` по плану CT-06: `record` по кортежам
 * ключей формы. Нужна, потому что `record` и `arrayOf` из модуля не экспортируются, а код продукта S0
 * не правит; настоящий экспорт `serializeSchema` гоняется рядом и даёт путь `emitAny`.
 * Самодостаточна: исполняется в странице.
 */
function installReplica(): void {
  const INDENT = '  ';
  type Emit = (value: unknown, depth: number) => string;
  const definedKeys = (obj: object): string[] =>
    Object.keys(obj).filter((k) => (obj as Record<string, unknown>)[k] !== undefined);
  const byCodeUnits = (keys: string[]): string[] => keys.sort();
  function emitMembers(
    keys: readonly string[],
    obj: Record<string, unknown>,
    depth: number,
    emitValue: (key: string) => Emit,
  ): string {
    if (keys.length === 0) return '{}';
    const pad = INDENT.repeat(depth + 1);
    const members = keys.map(
      (key) => `${pad}${JSON.stringify(key)}: ${emitValue(key)(obj[key], depth + 1)}`,
    );
    return `{\n${members.join(',\n')}\n${INDENT.repeat(depth)}}`;
  }
  const emitAny: Emit = (value, depth) => {
    if (Array.isArray(value)) return emitArray(value, depth, emitAny);
    if (typeof value === 'object' && value !== null) {
      const obj = value as Record<string, unknown>;
      return emitMembers(byCodeUnits(definedKeys(obj)), obj, depth, () => emitAny);
    }
    return JSON.stringify(value) ?? 'null';
  };
  function emitArray(items: readonly unknown[], depth: number, emitItem: Emit): string {
    if (items.length === 0) return '[]';
    const pad = INDENT.repeat(depth + 1);
    const lines = items.map((item) => `${pad}${emitItem(item, depth + 1)}`);
    return `[\n${lines.join(',\n')}\n${INDENT.repeat(depth)}]`;
  }
  const record =
    (known: readonly string[], children: Record<string, Emit> = {}): Emit =>
    (value, depth) => {
      if (typeof value !== 'object' || value === null) return emitAny(value, depth);
      const obj = value as Record<string, unknown>;
      const present = new Set(definedKeys(obj));
      const keys = [
        ...known.filter((k) => present.has(k)),
        ...byCodeUnits([...present].filter((k) => !known.includes(k))),
      ];
      return emitMembers(
        keys,
        obj,
        depth,
        (key) => (Object.hasOwn(children, key) ? children[key] : undefined) ?? emitAny,
      );
    };
  const arrayOf =
    (emitItem: Emit): Emit =>
    (value, depth) =>
      Array.isArray(value) ? emitArray(value, depth, emitItem) : emitAny(value, depth);

  const field = record(['id', 'name', 'type', 'required', 'description']);
  const response = record(['status', 'description', 'example']);
  const contract = record(['id', 'form', 'title', 'method', 'path', 'body', 'responses'], {
    body: arrayOf(field),
    responses: arrayOf(response),
  });
  // карта по id связи: записи в порядке id по кодовым единицам (architecture.md 3.2.3)
  const byEdge: Emit = (value, depth) => {
    const obj = value as Record<string, unknown>;
    return emitMembers(byCodeUnits(definedKeys(obj)), obj, depth, () => arrayOf(contract));
  };
  const file = record(['formatVersion', 'schemaId', 'edges'], { edges: byEdge });
  (window as unknown as Win).__replica = (obj) => `${file(obj, 0)}\n`;
}

let CDP: CDPSession;
let MACHINE: Machine;
let C_TEXT = '';
let C_SHA = '';

test.describe('S0: текст контрактов PERF500-C в странице', () => {
  test.skip(process.env.PERF_S0 !== '1', 'замер S0: запуск с PERF_S0=1');

  test.beforeAll(() => {
    const pair = buildPerf500C();
    C_TEXT = pair.contracts;
    C_SHA = sha256(C_TEXT);
    expect(pair.contractTotal, 'в C 3500 контрактов').toBe(3500);
    expect(C_TEXT.length, 'C около 14 МБ').toBeGreaterThan(12_000_000);
  });

  test.beforeEach(async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(tid(page, 'create-project')).toBeVisible();
    await page.waitForTimeout(500);
    CDP = await page.context().newCDPSession(page);
    await CDP.send('Performance.enable');
    await CDP.send('HeapProfiler.enable');
    await page.evaluate((text) => {
      const w = window as unknown as Win;
      w.__c = text;
      w.__bytes = new TextEncoder().encode(text);
    }, C_TEXT);
    MACHINE = await calibrate(page, CDP);
  });

  /**
   * Серия WARMUP+SAMPLES замеров; при медиане от 75 % порога калибровка повторяется и снимается вторая
   * серия, вердикт — медиана десяти (как busyVerdict, коммит b6bd58b). Печатает строку S0RESULT.
   */
  async function measure(
    page: Page,
    name: string,
    fork: number,
    one: () => Promise<{ ms: number; parts?: Record<string, number>; longest: number }>,
  ): Promise<number> {
    const runSeries = async (n: number) => {
      machineLoad(`before ${name} series=${n}`);
      const all: number[] = [];
      const longs: number[] = [];
      const parts: Record<string, number[]> = {};
      for (let k = 0; k < RUNS; k++) {
        await collectGarbage(CDP);
        await settle(page);
        const r = await one();
        all.push(r.ms);
        longs.push(r.longest);
        for (const [key, v] of Object.entries(r.parts ?? {})) (parts[key] ??= []).push(v);
      }
      machineLoad(`after ${name} series=${n}`);
      const kept = all.slice(WARMUP);
      console.log(
        `S0 ${name} series=${n} applied=${MACHINE.applied.toFixed(2)} stretch=${MACHINE.stretch.toFixed(2)} warm=${Math.round(all[0]!)} samples=${JSON.stringify(kept.map(Math.round))} median=${Math.round(median(kept))} longestLongTask=${JSON.stringify(longs.slice(WARMUP).map(Math.round))} parts=${JSON.stringify(Object.fromEntries(Object.entries(parts).map(([key, v]) => [key, v.slice(WARMUP).map((x) => Math.round(x * 10) / 10)])))}`,
      );
      return kept;
    };
    const first = await runSeries(1);
    let verdict = median(first);
    let series = 1;
    if (verdict >= fork * 0.75) {
      MACHINE = await calibrate(page, CDP);
      const second = await runSeries(2);
      verdict = pooledMedian([...first, ...second]);
      series = 2;
    }
    const near = Math.abs(verdict - fork) <= fork * 0.25;
    console.log(
      `S0RESULT ${JSON.stringify({ name, fork, medianMs: Math.round(verdict * 10) / 10, series, near, note: near ? 'близко к порогу — лиду перемерить в тишине' : '' })}`,
    );
    return verdict;
  }

  test('разбор C: декодирование, JSON.parse, обход ключей (вход с чтением, Р-13)', async ({
    page,
  }) => {
    const one = async () => {
      await startLongTasks(page);
      // Работа идёт в настоящей задаче (таймер): вызов через CDP не попадает в longtask и в TaskDuration
      const r = await page.evaluate(
        () =>
          new Promise<{
            decode: number;
            parse: number;
            walk: number;
            total: number;
            contracts: number;
            keys: number;
          }>((resolve) =>
            setTimeout(() => {
              const w = window as unknown as Win;
              const t0 = performance.now();
              const decoded = new TextDecoder().decode(w.__bytes!);
              const t1 = performance.now();
              const parsed = JSON.parse(decoded) as {
                edges: Record<string, Array<Record<string, unknown>>>;
              };
              const t2 = performance.now();
              let contracts = 0;
              let keys = 0;
              for (const id of Object.keys(parsed.edges)) {
                for (const c of parsed.edges[id]!) {
                  contracts++;
                  keys += Object.keys(c).length;
                }
              }
              const t3 = performance.now();
              resolve({
                decode: t1 - t0,
                parse: t2 - t1,
                walk: t3 - t2,
                total: t3 - t0,
                contracts,
                keys,
              });
            }, 0),
          ),
      );
      const longs = await stopLongTasks(page);
      expect(r.contracts, 'обход нашёл все 3500 контрактов').toBe(3500);
      return {
        ms: r.total,
        parts: { decode: r.decode, parse: r.parse, walk: r.walk },
        longest: Math.max(0, ...longs),
      };
    };
    await measure(page, 'parse-c', FORK_READ_MS, one);
  });

  test('сериализация C нынешним эмиттером без порций (Р-02, NFR-21б)', async ({ page }) => {
    // Один раз и без замера: модуль продукта с dev-сервера, разобранный объект C, контроль выхода.
    const control = await page.evaluate(async () => {
      const w = window as unknown as Win;
      const modulePath = '/src/storage/serialization/serialize.ts';
      const mod = (await import(/* @vite-ignore */ modulePath)) as {
        serializeSchema: (schema: unknown) => string;
      };
      const obj = JSON.parse(w.__c!) as unknown;
      w.__obj = obj;
      w.__serializeSchema = (contracts) =>
        mod.serializeSchema({
          formatVersion: 1,
          id: 'sch_s0',
          kind: 'architecture',
          name: 'S0',
          nodes: [],
          edges: [],
          layout: { nodes: {}, edges: {} },
          contracts,
        });
      return { chars: w.__c!.length };
    });
    await page.evaluate(installReplica);
    // Контроль измерительной оснастки (а не кода продукта): обе сборки пишут весь C и ничего не теряют.
    const check = await page.evaluate(() => {
      const w = window as unknown as Win;
      const real = w.__serializeSchema!(w.__obj);
      const replica = w.__replica!(w.__obj);
      // emitAny пишет ключи по кодовым единицам, источник — в порядке вставки: сверка не зависит от порядка
      const sorted = (v: unknown): unknown =>
        Array.isArray(v)
          ? v.map(sorted)
          : typeof v === 'object' && v !== null
            ? Object.fromEntries(
                Object.keys(v)
                  .sort()
                  .map((k) => [k, sorted((v as Record<string, unknown>)[k])]),
              )
            : v;
      const back = (JSON.parse(real) as { contracts: unknown }).contracts;
      return {
        realChars: real.length,
        replicaChars: replica.length,
        realRoundTrip: JSON.stringify(sorted(back)) === JSON.stringify(sorted(w.__obj)),
        replicaRoundTrip: JSON.stringify(JSON.parse(replica)) === JSON.stringify(w.__obj),
        replicaIsCanonicalOfSource: replica === w.__c,
      };
    });
    console.log(
      `S0 serialize-control source=${control.chars} sha256=${C_SHA} ${JSON.stringify(check)}`,
    );
    expect(check.realRoundTrip, 'serializeSchema вернул все контракты').toBe(true);
    expect(check.replicaRoundTrip, 'копия эмиттера вернула все контракты').toBe(true);

    const timed = (which: 'real' | 'replica') => async () => {
      await startLongTasks(page);
      const r = await page.evaluate(
        (mode) =>
          new Promise<{ ms: number; encode: number; chars: number }>((resolve) =>
            setTimeout(() => {
              const w = window as unknown as Win;
              const t0 = performance.now();
              const text = mode === 'real' ? w.__serializeSchema!(w.__obj) : w.__replica!(w.__obj);
              const ms = performance.now() - t0;
              // в Tauri текст перед записью кодируется в байты: считаем отдельно, в медиану не входит
              const t1 = performance.now();
              const bytes = new TextEncoder().encode(text);
              resolve({
                ms,
                encode: performance.now() - t1,
                chars: bytes.length > 0 ? text.length : 0,
              });
            }, 0),
          ),
        which,
      );
      const longs = await stopLongTasks(page);
      expect(r.chars, 'записан весь файл').toBeGreaterThan(12_000_000);
      return { ms: r.ms, parts: { encode: r.encode }, longest: Math.max(0, ...longs) };
    };
    // «Самая длинная задача» записи без порций — один синхронный вызов: она равна времени вызова.
    await measure(page, 'serialize-c-emitAny(serializeSchema)', FORK_SERIALIZE_MS, timed('real'));
    await measure(page, 'serialize-c-record(replica)', FORK_SERIALIZE_MS, timed('replica'));
  });
});
