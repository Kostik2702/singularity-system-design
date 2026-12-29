import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderJsonSchemas } from '../src/model/schema/json-schema';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'schema');

mkdirSync(outDir, { recursive: true });

for (const [file, content] of Object.entries(renderJsonSchemas())) {
  writeFileSync(join(outDir, file), content);
  console.log(`wrote schema/${file}`);
}
