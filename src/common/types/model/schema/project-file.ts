import type { z } from 'zod';
import type { ProjectSchemaEntrySchema, ProjectFileSchema } from '../../../../model/schema/format';

export type ProjectSchemaEntry = z.output<typeof ProjectSchemaEntrySchema>;

export type ProjectFile = z.output<typeof ProjectFileSchema>;
