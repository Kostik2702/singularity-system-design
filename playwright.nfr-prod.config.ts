import { defineConfig } from '@playwright/test';

// SSD-609 (CT-T7b): абсолютные пороги времени вида контрактов — NFR-04 (nfr-time-entry), NFR-06 и NFR-09
// (nfr-time-edge200), NFR-21б (nfr-time-prod) — замеряются на production-сборке веба (`vite build` + `vite preview`),
// не в dev-сервере (решения владельца 18.12.2026 в ленте SSD-480 и 19.12.2026 в ленте SSD-609): в dev React раздут ~10×.
// Относительные пороги (NFR-01, 05, 18, 21а, nfr-time-sheet) — в dev. Свой порт 1489 (1420 занят dev-сервером основного
// конфига; NFR_PROD_PORT — для частной копии). Каталог сборки — NFR_PROD_DIST (по умолчанию в test-results/, вне git),
// чтобы чужой `vite build` в dist/ не стёр файлы под работающим preview. Один воркер: параллельные серии портят замеры.
// Запуск: npx playwright test -c playwright.nfr-prod.config.ts
const DEFAULT_PORT = 1489;
const PORT = Number(process.env.NFR_PROD_PORT ?? DEFAULT_PORT);
const DIST = process.env.NFR_PROD_DIST ?? 'test-results/nfr-prod-dist';

export default defineConfig({
  testDir: 'tests/e2e/contracts',
  testMatch: /nfr-time-(entry|edge200|prod)\.spec\.ts$/,
  outputDir: 'test-results/nfr-prod',
  timeout: 900_000,
  workers: 1,
  // забытый `test.only` в CI — ошибка, а не зелёный прогон одного теста (SSD-826)
  forbidOnly: !!process.env.CI,
  // сброс страницы посреди серии — быстрый красный, а не ожидание до таймаута теста (SSD-630)
  use: { baseURL: `http://localhost:${PORT}`, actionTimeout: 30_000, navigationTimeout: 30_000 },
  webServer: {
    command: `npx vite build --outDir "${DIST}" --emptyOutDir && npx vite preview --outDir "${DIST}" --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 300_000,
  },
  projects: [{ name: 'nfr-prod', use: { browserName: 'chromium' } }],
});
