import type {
  ExportContractsFailure,
  ExportErrorDetails,
} from '../../common/types/features/export/export-files';
import type { ValueOf } from '../../common/types/shared/value-of';
import type { EXPORT_STAGE } from '../../common/constants/features/export-stage';

/**
 * `read`: a schema file of the project, or (with `contracts`) the contracts file of a schema; `write`: the export
 * folder or a file in it; `render`: the picture or the text of a schema, `path` is its export file.
 */
export class ExportError extends Error {
  readonly kind: ValueOf<typeof EXPORT_STAGE>;
  readonly path: string;
  /** Only for `read`: the contracts file of this schema was not read; the dialog words it by reason and name. */
  readonly contracts?: ExportContractsFailure;

  constructor(kind: ValueOf<typeof EXPORT_STAGE>, path: string, details: ExportErrorDetails = {}) {
    const { cause, contracts } = details;

    super(`Export failed (${kind}): ${path}`, cause === undefined ? undefined : { cause });
    this.name = 'ExportError';
    this.kind = kind;
    this.path = path;

    if (contracts !== undefined) {
      this.contracts = contracts;
    }
  }
}
