import type { SchemaFile } from '../../../common/types/model/schema/schema';
import { trimmedName } from './checks';

/** Checks: empty_name. */
export function renameSchema(draft: SchemaFile, name: string): void {
  draft.name = trimmedName(name, 'schema');
}
