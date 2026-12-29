import { toJSONSchema, type ZodMiniType } from 'zod/mini';
import { ContractDocSchema } from '@/model/contracts/forms/doc-schema';
import { ProjectFileSchema, SchemaFileSchema } from './format';

/** File name in `schema/` -> exact file content. Single source for the generator script and its freshness test. */
export function renderJsonSchemas(): Record<string, string> {
  const render = (s: ZodMiniType) =>
    `${JSON.stringify(toJSONSchema(s, { io: 'input' }), null, 2)}\n`;

  return {
    'schema.schema.json': render(SchemaFileSchema),
    'project.schema.json': render(ProjectFileSchema),
    'contracts.schema.json': render(ContractDocSchema),
  };
}
