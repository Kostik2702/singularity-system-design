import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { CommandDeps } from './command-deps';

export interface DeleteDeps extends CommandDeps {
  getSchema: () => SchemaFile;
}
