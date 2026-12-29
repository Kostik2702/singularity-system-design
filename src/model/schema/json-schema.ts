import { toJSONSchema, type z } from 'zod';
import { ContractDocSchema } from '../contracts/forms/doc-schema';
import { ProjectFileSchema, SchemaFileSchema } from './format';

/** File name in `schema/` -> exact file content. Single source for the generator script and its freshness test. */
export function renderJsonSchemas(): Record<string, string> {
  const render = (s: z.ZodType) => `${JSON.stringify(toJSONSchema(s, { io: 'input' }), null, 2)}\n`;

  return {
    'schema.schema.json': render(SchemaFileSchema),
    'project.schema.json': render(ProjectFileSchema),
    'contracts.schema.json': render(ContractDocSchema),
  };
}
