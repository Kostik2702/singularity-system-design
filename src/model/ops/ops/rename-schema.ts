import type { SchemaFile } from '@/common/types/model/schema/schema';
import { trimmedName } from './checks';

export function renameSchema(draft: SchemaFile, name: string): void {
  draft.name = trimmedName(name, 'schema');
}
