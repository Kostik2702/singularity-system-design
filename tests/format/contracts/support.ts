import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020';

const here = path.dirname(fileURLToPath(import.meta.url));

export const FIX = path.join(here, 'fixtures');
const SCHEMA_DIR = path.resolve(here, '../../../schema');

export function readText(dir: string, name: string): string {
  return readFileSync(path.join(dir, name), 'utf8');
}

function readJson(file: string): object {
  return JSON.parse(readFileSync(path.join(SCHEMA_DIR, file), 'utf8')) as object;
}

// Strict on: an unknown keyword in the generated JSON Schema must fail here, not pass unnoticed.
const ajv = new Ajv2020({ allErrors: true, strict: true });
const contracts = ajv.compile(readJson('contracts.schema.json'));
const schema = ajv.compile(readJson('schema.schema.json'));

export interface Verdict {
  isValid: boolean;
  messages: string[];
}

function run(validate: typeof contracts, value: unknown): Verdict {
  return {
    isValid: validate(value) as boolean,
    messages: (validate.errors ?? []).map(
      (error) => `${error.instancePath || '/'} ${error.message ?? ''}`,
    ),
  };
}

export function ajvContracts(value: unknown): Verdict {
  return run(contracts, value);
}

export function ajvSchema(value: unknown): Verdict {
  return run(schema, value);
}
