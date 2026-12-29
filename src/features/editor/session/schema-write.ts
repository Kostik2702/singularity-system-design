import type { SessionContext } from '../../../common/types/features/editor/session-context';
import type { SchemaFile } from '../../../common/types/model/schema/schema';
import type { Project } from '../../../common/types/storage/project';
import { PROJECT_ERROR } from '../../../common/constants/storage/project-error';
import { saveSchema } from '../../../storage/projects';
import { ProjectOpError } from '../screen/errors';
import { settleLost } from './lost-schemas';
import { setState } from './session-context';

export function writeSchema(context: SessionContext, schema: SchemaFile, onlyGone?: true) {
  const { storage, queue, lost } = context;
  // read before the answer is taken in (`learn`), which forgets it
  let silent = false;
  let given: Project | null = null;

  return queue
    .change(
      (current) => {
        // A rename goes around the editor state, so the name in `project.json` is the current one.
        const entry = current.manifest.schemas.find((e) => e.id === schema.id);
        const named = entry === undefined ? schema : { ...schema, name: entry.name };

        silent = lost.savingId === schema.id;
        given = current;

        return saveSchema(storage, current, named, { onlyGone });
      },
      (value) => value,
    )
    .then((result) => {
      // the writer reads the flags: the file is on disk (maybe not the one `project.json` names), the next cycle
      // repeats it with the stamp
      if (!result.ok) {
        // the sheet is on disk and only its record is not: the write that brings that returns the schema
        if (result.error.schemaWritten && result.error.gone?.includes(schema.id)) {
          lost.unlisted.add(schema.id);
        }

        throw Object.assign(new ProjectOpError(result.error), {
          schemaWritten: result.error.schemaWritten === true,
          schemaMoved: result.error.schemaMoved === true,
          schemaLost: result.error.schemaLost === true,
          foreignProject: result.error.code === PROJECT_ERROR.projectMismatch,
          sheetKept: result.error.sheetKept === true,
        });
      }

      const sheetKept = result.sheetKept === true;

      // found on disk (G-44): nothing is written, and it is not lost
      if (result.value === given) {
        const removed = new Set(context.state.removed);

        removed.delete(schema.id);
        setState(context, { removed });
        settleLost(context, removed);

        return { sheetKept };
      }

      // lost, and back with this very write
      if (result.lost && !silent && !context.state.returned.includes(schema.id)) {
        setState(context, { returned: [...context.state.returned, schema.id] });
      }

      return { schemaReturned: result.restored?.includes(schema.id) === true, sheetKept };
    });
}
