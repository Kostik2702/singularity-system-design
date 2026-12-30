import { toJSONSchema, type ZodMiniType } from 'zod/mini';
import { ContractDocSchema } from '@/model/contracts/forms/doc-schema';
import { ProjectFileSchema, SchemaFileSchema } from './format';

/** Single source for the generator script and its freshness test. */
export function renderJsonSchemas(): Record<string, string> {
  const render = (schema: ZodMiniType) =>
    `${JSON.stringify(toJSONSchema(schema, { io: 'input' }), null, 2)}\n`;

  return {
    'schema.schema.json': render(SchemaFileSchema),
    'project.schema.json': render(ProjectFileSchema),
    'contracts.schema.json': render(ContractDocSchema),
  };
}
