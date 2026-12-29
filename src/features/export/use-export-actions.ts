import { useEffect, useMemo, useRef } from 'react';
import type {
  ExportActions,
  ExportClick,
  ExportWindow,
} from '../../common/types/features/export/export-dialog';
import type { SheetRenderer } from '../../common/types/features/export/export-files';
import { useTranslation } from '../../i18n';
import { runExport } from './export-files';

// `import()`: the drawing code (html-to-image and the sheet) comes with the first picture, not with the
// start of the app (NFR-07, SSD-849). A load that fails is not kept here, the next export asks again.
const lazySheetRenderer: SheetRenderer = {
  png: async (job) => (await import('./sheet-image')).domSheetRenderer.png(job),
  svg: async (job) => (await import('./sheet-image')).domSheetRenderer.svg(job),
};

/** What the buttons of the export window do. */
export function useExportActions(source: ExportWindow): ExportActions {
  const { t } = useTranslation();
  const { busy } = source.state;
  const chooseButton = useRef<HTMLButtonElement>(null);
  const focusChoose = useRef(false);

  // the button can take the focus only once it is enabled again
  useEffect(() => {
    if (busy || !focusChoose.current) {
      return;
    }

    focusChoose.current = false;
    chooseButton.current?.focus();
  }, [busy]);

  const labels = useMemo(
    () => ({
      nodes: t('export.markdown.nodes'),
      edges: t('export.markdown.edges'),
      notes: t('export.markdown.notes'),
      schemas: t('export.markdown.schemas'),
      fields: { tech: t('registry.field.tech') },
    }),
    [t],
  );
  const click: ExportClick = { ...source, labels, focusChoose };

  return {
    chooseButton,
    chooseFolder: () => chooseFolder(click),
    run: () => startExport(click),
    dismiss: () => dismiss(click),
  };
}

async function chooseFolder({ props, app, state, destination }: ExportClick): Promise<void> {
  const { project } = props;
  const { platform, settings, updateSettings } = app;
  const { setChosen, setUnsaved, setBusy, setFiles, setError } = state;
  const { withheld, trusted, setTrusted } = destination;

  setBusy(true);

  try {
    const picked = await platform.pickDirectory();

    if (picked !== null) {
      setChosen(picked);

      if (withheld || trusted !== undefined) {
        setTrusted(picked);
      }

      setFiles(null);
      setError(null);
      // A failed write does not stop the export: the folder applies to this one, the user is told.
      const saved = await updateSettings({
        exportFolders: { ...settings.exportFolders, [project.dir]: picked },
      });

      setUnsaved(!saved.ok);
    }
  } catch (cause) {
    setError(cause);
  } finally {
    setBusy(false);
  }
}

async function startExport(click: ExportClick): Promise<void> {
  const { props, app, state, destination, labels, language, focusChoose } = click;
  const { project, schema, renderer = lazySheetRenderer, readContracts } = props;
  const { storage } = app;
  const { scope, format, setBusy, setFiles, setError } = state;
  const { folder, doubtful, setForeign, holdsForeignProject } = destination;

  setBusy(true);
  setFiles(null);
  setError(null);

  try {
    if (doubtful) {
      const isForeign = await holdsForeignProject();

      if (isForeign) {
        focusChoose.current = true;
        setForeign(true);

        return;
      }
    }

    setFiles(
      await runExport({
        storage,
        project,
        schema,
        scope,
        format,
        folder,
        labels,
        language,
        renderer,
        readContracts,
      }),
    );
  } catch (cause) {
    setError(cause);
  } finally {
    setBusy(false);
  }
}

/** Closes the window; what the last export said is dropped. */
function dismiss({ props, state }: ExportClick): void {
  const { onClose } = props;

  state.setFiles(null);
  state.setError(null);
  state.setUnsaved(false);
  onClose();
}
