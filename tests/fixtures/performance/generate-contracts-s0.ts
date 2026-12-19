// Прежняя точка входа генератора S0 (SSD-459). С SSD-608 пару PERF500-C строит generate-contracts.ts в окончательном
// формате CT-01; здесь остался только `buildPerf500C` для tests/editor/session-contracts/nfr23-perf500.test.ts
// (вне зоны SSD-608): когда тот перейдёт на `buildFixture('PERF500-C')`, файл удаляется.
import { buildFixture } from './generate-contracts';

/** Пара PERF500-C (S с индексом 5 у каждой связи, C — 3500 контрактов) в окончательном формате. */
export function buildPerf500C(): { schema: string; contracts: string; contractTotal: number } {
  const pair = buildFixture('PERF500-C');
  return { schema: pair.schema, contracts: pair.contracts!, contractTotal: pair.contractTotal };
}
