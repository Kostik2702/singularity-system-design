import type { SchemaFile } from '../model/schema/schema';
import type { CommandDeps } from './command-deps';

export interface DeleteDeps extends CommandDeps {
  getSchema: () => SchemaFile;
}
