import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020';

const here = path.dirname(fileURLToPath(import.meta.url));

export const FIX = path.join(here, 'fixtures');
const SCHEMA_DIR = path.resolve(here, '../../../schema');

export const readText = (dir: string, name: string): string =>
  readFileSync(path.join(dir, name), 'utf8');
const readJson = (file: string): object =>
  JSON.parse(readFileSync(path.join(SCHEMA_DIR, file), 'utf8')) as object;

// Strict on: an unknown keyword in the generated JSON Schema must fail here, not pass unnoticed.
const ajv = new Ajv2020({ allErrors: true, strict: true });
const contracts = ajv.compile(readJson('contracts.schema.json'));
const schema = ajv.compile(readJson('schema.schema.json'));

export interface Verdict {
  valid: boolean;
  messages: string[];
}
const run = (v: typeof contracts, value: unknown): Verdict => ({
  valid: v(value) as boolean,
  messages: (v.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`),
});

export const ajvContracts = (value: unknown): Verdict => run(contracts, value);
export const ajvSchema = (value: unknown): Verdict => run(schema, value);
