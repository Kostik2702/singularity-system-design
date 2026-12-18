import type { SchemaFile } from '../../model';
import type {
  PersistableState,
  PersistableStore,
  SchemaOnlyState,
  SchemaOnlyStore,
} from './persistable-store';

// The schema is immutable, so its reference stands for its revision: an edit makes a new object,
// an undo returns an older one. The number is only ever compared for equality.
const revisions = new WeakMap<SchemaFile, number>();
let nextRevision = 1;

const revisionOf = (schema: SchemaFile): number => {
  let rev = revisions.get(schema);
  if (rev === undefined) {
    rev = nextRevision;
    nextRevision += 1;
    revisions.set(schema, rev);
  }
  return rev;
};

const adapt = (state: SchemaOnlyState): PersistableState => ({
  schema: state.schema,
  contracts: { kind: 'unloaded' },
  schemaDirty: state.isDirty,
  contractsDirty: false,
  schemaEpoch: state.schemaEpoch,
  schemaRev: revisionOf(state.schema),
  contractsRev: 0,
  markSaved: () => state.markSaved(),
});

/** A schema-only store seen as a store with a contracts part that never gets loaded. */
export function fromSchemaOnlyStore(store: SchemaOnlyStore): PersistableStore {
  return {
    getState: () => adapt(store.getState()),
    subscribe: (listener) => store.subscribe((state, prev) => listener(adapt(state), adapt(prev))),
  };
}

/** The parts of a schema-only setup: the contracts part is absent, so its writer is never called. */
export function schemaOnlyParts({
  store,
  save,
}: {
  store: SchemaOnlyStore;
  save: (schema: SchemaFile) => Promise<unknown>;
}) {
  return {
    store: fromSchemaOnlyStore(store),
    saveSchema: save,
    saveContracts: () => Promise.resolve(),
  };
}
