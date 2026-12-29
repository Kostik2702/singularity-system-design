import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import type { ExportDialogProps } from '../../common/types/features/export/export-dialog';
import type {
  ExportFormat,
  ExportScope,
  SheetRenderer,
} from '../../common/types/features/export/export-files';
import { EXPORT_SCOPE } from '../../common/constants/features/export-scope';
import { EXPORT_FORMAT } from '../../common/constants/features/export-format';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { EXPORT_STAGE } from '../../common/constants/features/export-stage';
import { CONTRACTS_NS, useTranslation } from '../../i18n';
import { pathKey, readManifestOnDisk } from '../../storage/projects';
import { Button } from '../../ui/components/button';
import { Dialog } from '../../ui/components/dialog';
import { Icon } from '../../ui/components/icon';
import { Notice } from '../../ui/components/notice';
import { RadioCard } from '../../ui/components/radio-card';
import { SegmentedControl } from '../../ui/components/segmented';
import { errorReason, failedPathText, ProjectOpError, useAppContext } from '../app-context';
import { ExportError, runExport } from './export-files';

const SCOPES: ExportScope[] = [EXPORT_SCOPE.currentDiagram, EXPORT_SCOPE.wholeProject];
const FORMATS: ExportFormat[] = [EXPORT_FORMAT.markdown, EXPORT_FORMAT.png, EXPORT_FORMAT.svg];

const labelClass = 'text-caption text-muted';

// `import()`: the drawing code (html-to-image and the sheet) comes with the first picture, not with the
// start of the app (NFR-07, SSD-849). A load that fails is not kept here, the next export asks again.
const lazySheetRenderer: SheetRenderer = {
  png: async (job) => (await import('./sheet-image')).domSheetRenderer.png(job),
  svg: async (job) => (await import('./sheet-image')).domSheetRenderer.svg(job),
};

/** The folder of the project or any in it: whole segments of the path, in any case and Unicode form. */
const isInside = (folder: string, dir: string) =>
  `${pathKey(folder)}/`.startsWith(`${pathKey(dir)}/`);

// The key still held down after it pressed Export must not press the button that takes the focus.
const ignoreRepeat = (event: KeyboardEvent) => {
  if (event.repeat && (event.key === KEYBOARD_KEY.enter || event.key === KEYBOARD_KEY.space)) {
    event.preventDefault();
  }
};

export function ExportDialog({
  open,
  onClose,
  project,
  schema,
  renderer = lazySheetRenderer,
  readContracts,
}: ExportDialogProps) {
  const { t, i18n } = useTranslation();
  // Taken at render, like `labels`: by the click the interface may speak another language already.
  const language = i18n.language;
  const { storage, platform, settings, updateSettings } = useAppContext();
  const [scope, setScope] = useState<ExportScope>(EXPORT_SCOPE.currentDiagram);
  const [format, setFormat] = useState<ExportFormat>(EXPORT_FORMAT.markdown);
  const [chosen, setChosen] = useState(() => settings.exportFolders?.[project.dir]);
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  // Another project lies in the folder by now (SSD-799): found when the window opens and before a write.
  const [foreign, setForeign] = useState(false);
  // Picked in answer to the warning: the person's own choice, not checked again.
  const [trusted, setTrusted] = useState<string>();
  const chooseButton = useRef<HTMLButtonElement>(null);
  const focusChoose = useRef(false);
  const warningId = useId();

  const folder = chosen ?? storage.join(project.dir, 'export');
  const doubtful = folder !== trusted && isInside(folder, project.dir);
  const withheld = foreign && doubtful;

  // Reads only: `openProject` would also remove the temporary files in another project's folder.
  const holdsForeignProject = useCallback(async () => {
    const read = await readManifestOnDisk(storage, project.dir, project.manifest.id);

    return !read.ok && read.error.code === PROJECT_ERROR.projectMismatch;
  }, [storage, project.dir, project.manifest.id]);

  useEffect(() => {
    if (!open) {
      return;
    }

    let live = true;

    // only raises the warning: a late answer cannot take away the one found by the click
    void holdsForeignProject().then((found) => {
      if (live && found) {
        setForeign(true);
      }
    });

    return () => {
      live = false;
      setForeign(false);
    };
  }, [open, holdsForeignProject]);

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

  const chooseFolder = async () => {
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
  };

  const run = async () => {
    setBusy(true);
    setFiles(null);
    setError(null);

    try {
      if (doubtful && (await holdsForeignProject())) {
        focusChoose.current = true;
        setForeign(true);

        return;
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
  };

  const dismiss = () => {
    setFiles(null);
    setError(null);
    setUnsaved(false);
    onClose();
  };

  const failure = (cause: unknown): string => {
    if (cause instanceof ExportError && cause.contracts !== undefined) {
      const blocked = t('exportBlocked', {
        ns: CONTRACTS_NS,
        schema: cause.contracts.schemaName,
        path: cause.path,
      });

      return `${t('export.result.failure')} ${blocked}`;
    }

    if (cause instanceof ExportError) {
      if (cause.kind === EXPORT_STAGE.load) {
        return `${t('export.result.failure')} ${t('export.result.loadFailed')}`;
      }

      if (cause.kind === EXPORT_STAGE.render) {
        return `${t('export.result.failure')} ${cause.path}`;
      }

      // another project in the folder (SSD-799), reserved words in a schema file (SSD-201) or a file that holds
      // something else (SSD-790): the file is not damaged, the reason is told in its own words
      const refused = cause.cause instanceof ProjectOpError ? cause.cause.projectError : null;

      if (
        refused?.code === PROJECT_ERROR.projectMismatch ||
        refused?.holds !== undefined ||
        refused?.formatErrors?.every((e) => e.reserved)
      ) {
        return `${t('export.result.failure')} ${errorReason(t, cause.cause)}`;
      }

      return `${t('export.result.failure')} ${failedPathText(t, cause.kind, cause.path)}`;
    }

    return t('export.result.failure');
  };

  return (
    <Dialog
      open={open}
      size="lg"
      data-testid="export-panel"
      onOpenChange={(next) => {
        if (!next && !busy) {
          dismiss();
        }
      }}
      title={t('export.title')}
      actions={
        <>
          <Button
            variant={files === null ? 'quiet' : 'primary'}
            disabled={busy}
            onClick={dismiss}
            data-testid="export-cancel"
          >
            {files === null ? t('common.cancel') : t('common.done')}
          </Button>
          <Button
            variant={files === null ? 'primary' : 'default'}
            disabled={busy || withheld}
            onClick={() => void run()}
            data-testid="export-run"
          >
            {t('export.run')}
          </Button>
        </>
      }
    >
      <div data-testid="export-dialog" className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <span id="export-scope-label" className={labelClass}>
            {t('export.scope.title')}
          </span>
          <SegmentedControl
            data-testid="export-scope"
            aria-labelledby="export-scope-label"
            className="self-start"
            value={scope}
            disabled={busy}
            onValueChange={setScope}
            options={SCOPES.map((value) => ({ value, label: t(`export.scope.${value}`) }))}
          />
        </div>
        <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
          <legend className={`${labelClass} mb-1.5 p-0`}>{t('export.format.title')}</legend>
          <RadioCard
            aria-label={t('export.format.title')}
            value={format}
            disabled={busy}
            onValueChange={setFormat}
            options={FORMATS.map((value) => ({
              value,
              title: t(`export.format.${value}.title`),
              description: t(`export.format.${value}.hint`),
              'data-testid': `export-format-${value}`,
            }))}
          />
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <span className={labelClass}>{t('export.destination')}</span>
          <div
            data-testid="export-destination-row"
            className="flex items-center justify-between gap-2"
          >
            <span data-testid="export-folder" className="min-w-0 font-mono text-mono break-all">
              {withheld ? null : folder}
            </span>
            <Button
              ref={chooseButton}
              className="shrink-0"
              disabled={busy}
              aria-describedby={withheld ? warningId : undefined}
              onKeyDown={ignoreRepeat}
              onClick={() => void chooseFolder()}
              data-testid="export-choose-folder"
            >
              {t('export.chooseFolder')}
            </Button>
          </div>
          {withheld ? (
            <div id={warningId} data-testid="export-foreign-warning">
              <Notice view="inline" tone="warning">
                {t('export.foreignProject')}
              </Notice>
            </div>
          ) : null}
        </div>
        {unsaved ? (
          <p
            data-testid="export-folder-warning"
            className="m-0 text-caption text-muted break-words"
          >
            {t('export.folderNotSaved')}
          </p>
        ) : null}
        {files !== null ? (
          <div className="flex flex-col gap-1.5">
            <span
              data-testid="export-success"
              className="flex items-start gap-2 text-body font-semibold text-text"
            >
              <Icon name="check" className="mt-0.5 text-success" />
              <span className="min-w-0 break-all">
                {t('export.result.success', { path: folder })}
              </span>
            </span>
            <ul data-testid="export-result" className="m-0 flex list-none flex-col gap-1 p-0">
              {files.map((path) => (
                <li
                  key={path}
                  data-testid="export-result-file"
                  className="font-mono text-mono break-all"
                >
                  {path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {error !== null ? (
          <p
            role="alert"
            data-testid="export-error"
            className="m-0 text-body text-danger break-words"
          >
            {failure(error)}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
