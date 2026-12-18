import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  buildPerf500C,
  CONTRACTS_PER_EDGE,
  perf500Text,
  sha256,
  writePerf500C,
} from '../../fixtures/performance/generate-contracts-s0';

// S0 (SSD-459), критерий 5: генератор детерминирован, а его файлы в git не попадают. Браузер не нужен.

test.describe('S0: генератор PERF500-C', () => {
  test('два запуска дают файлы с одинаковым sha256, форма и объём как в разделе 6 требований', async () => {
    const testInfo = test.info();
    const first = writePerf500C(testInfo.outputPath('run-1'));
    const second = writePerf500C(testInfo.outputPath('run-2'));
    expect(second.schemaSha, 'файл схемы').toBe(first.schemaSha);
    expect(second.contractsSha, 'файл контрактов').toBe(first.contractsSha);
    // контроль: файлы читаются с диска и совпадают с тем, что в памяти (sha256 не про пустое)
    expect(sha256(readFileSync(first.contractsPath, 'utf8'))).toBe(first.contractsSha);
    expect(first.contractTotal).toBe(700 * CONTRACTS_PER_EDGE);
    expect(first.contractsBytes, 'C около 14 МБ').toBeGreaterThan(12_000_000);
    expect(first.contractsBytes).toBeLessThan(16_000_000);

    const sheet = JSON.parse(readFileSync(first.schemaPath, 'utf8')) as {
      nodes: unknown[];
      edges: Array<Record<string, unknown>>;
    };
    expect(sheet.nodes).toHaveLength(500);
    expect(sheet.edges).toHaveLength(700);
    expect(sheet.edges.every((e) => e['contractCount'] === 5)).toBe(true);
    // индекс — последний ключ связи, остальное от эталона не отличается
    expect(sheet.edges.every((e) => Object.keys(e).at(-1) === 'contractCount')).toBe(true);
    const source = JSON.parse(perf500Text()) as typeof sheet;
    const withoutIndex = sheet.edges.map((e) => {
      const rest = { ...e };
      delete rest['contractCount'];
      return rest;
    });
    expect(withoutIndex).toEqual(source.edges);

    const contracts = JSON.parse(readFileSync(first.contractsPath, 'utf8')) as {
      edges: Record<string, Array<{ body: unknown[]; responses: Array<{ example: string }> }>>;
    };
    const lists = Object.values(contracts.edges);
    expect(lists).toHaveLength(700);
    for (const list of lists) {
      expect(list).toHaveLength(5);
      for (const c of list) {
        expect(c.body).toHaveLength(10);
        expect(c.responses[0]!.example.split('\n')).toHaveLength(20);
      }
    }
    expect(buildPerf500C().contracts).toBe(readFileSync(first.contractsPath, 'utf8'));
  });

  test('выходной каталог генератора по умолчанию в .gitignore', () => {
    const out = execFileSync(
      'git',
      ['check-ignore', 'test-results/contracts-s0/perf500-c.contracts.json'],
      {
        encoding: 'utf8',
      },
    );
    expect(out.trim()).toBe('test-results/contracts-s0/perf500-c.contracts.json');
  });
});
