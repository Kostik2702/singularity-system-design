import { useEffect, useState, useSyncExternalStore } from 'react';
import type { EditorSession } from '../../../common/types/features/editor/editor-session';
import type { Project } from '../../../common/types/storage/project';
import { useTranslation } from '../../../i18n';
import { contractsFileOf, loadSchema } from '../../../storage/projects';
import { Button } from '../../../ui/components/button';
import { useAppContext } from '../../app-context';
import { WarningBar } from './frame-alerts';
import { barStands } from './project-session';
import type {
  SavedApartBarProps,
  SavedApartViews,
} from '../../../common/types/features/editor/saved-apart';

/** What stands in place of the code of the bar when it did not load. */
const SAVED_APART_CODE = {
  failed: 'failed',
} as const;

/**
 * FR-19: the links of the schema have contracts and no contracts file lies beside its file. Never rejects: a file
 * that cannot be looked for gives no second phrase.
 */
async function lacksContracts(
  storage: ReturnType<typeof useAppContext>['storage'],
  project: Project,
  id: string,
): Promise<boolean> {
  const entry = project.manifest.schemas.find((e) => e.id === id);
  const read = await loadSchema(storage, project, id);

  if (!entry || !read.ok || !read.value.edges.some((edge) => edge.contractCount)) {
    return false;
  }

  const path = storage.join(project.dir, contractsFileOf(entry.file));

  return !(await storage.exists(path).catch(() => true));
}

/** FR-24: the code of the window did not come, its text stands as a bar. */
function TextBar({ model }: SavedApartBarProps) {
  const { t } = useTranslation();
  const { storage } = useAppContext();
  const id = model.returned[0]!;
  const [lacking, setLacking] = useState<string | null>(null);

  useEffect(() => {
    void lacksContracts(storage, model.project, id).then((lacks) => setLacking(lacks ? id : null));
  }, [storage, model.project, id]);
  const name = model.project.manifest.schemas.find((e) => e.id === id)?.name;

  return (
    <WarningBar onDismiss={() => model.takeReturned(id)}>
      {t('editor.screen.savedApart.text', { name })}
      {lacking === id ? ` ${t('editor.screen.savedApart.noContracts')}` : null}
    </WarningBar>
  );
}

/** The yellow bar of the open schema that is lost and has nothing to save (FR-12, FR-20). */
function LostBar({ model }: SavedApartBarProps) {
  const { t } = useTranslation();
  const { settings } = useAppContext();
  const session = model.session!;

  // the bar depends on whether something is edited
  useSyncExternalStore(session.store.subscribe, () => {
    const { schemaDirty, contractsDirty } = session.store.getState();

    return schemaDirty || contractsDirty;
  });

  if (!barStands(model, settings.autosave)) {
    return null;
  }

  const name = model.project.manifest.schemas.find((e) => e.id === session.schemaId)?.name;

  return (
    <WarningBar
      onDismiss={model.hush}
      actions={
        <Button size="xs" onClick={model.saveLost}>
          {t('editor.screen.saveSchema')}
        </Button>
      }
    >
      {t('editor.screen.alerts.schemaRemoved', { name })}
    </WarningBar>
  );
}

/**
 * The window "saved separately" and the bar of the lost open schema (SSD-835). The bar is always here: its button
 * saves the schema whatever becomes of other code. The code of the window comes with the first loss (G-42).
 */
export function useSavedApart(model: EditorSession): SavedApartViews {
  const [code, setCode] = useState<
    typeof import('./saved-apart') | typeof SAVED_APART_CODE.failed | null
  >(null);
  const lost = model.session !== null && model.removed.has(model.session.schemaId);
  const told = model.returned.length > 0;
  const needed = lost || told;

  useEffect(() => {
    if (needed && code === null) {
      void import('./saved-apart').then(setCode, () => setCode(SAVED_APART_CODE.failed));
    }
  }, [needed, code]);

  return {
    // one shape whatever the code: the bar that holds the focus is not made anew when it comes
    bar: (
      <>
        {lost ? <LostBar model={model} /> : null}
        {code === SAVED_APART_CODE.failed && told ? <TextBar model={model} /> : null}
      </>
    ),
    window:
      code !== null && code !== SAVED_APART_CODE.failed ? (
        <code.SavedApartWindow model={model} lacksContracts={lacksContracts} />
      ) : null,
  };
}
