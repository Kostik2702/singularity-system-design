import type * as zod from 'zod/mini';
import type { ProjectSchemaEntrySchema, ProjectFileSchema } from '@/model/schema/format';

export type ProjectSchemaEntry = zod.output<typeof ProjectSchemaEntrySchema>;

export type ProjectFile = zod.output<typeof ProjectFileSchema>;
