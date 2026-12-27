import { useMemo, useState } from 'react';
import { CONTRACTS_NS, useTranslation } from '../../i18n';
import type { SchemaFile } from '../../model';
import type { ContractsFile } from '../../model/contracts';
import type { Project, ProjectResult } from '../../storage/projects';
import { Button } from '../../ui/components/button';
import { Dialog } from '../../ui/components/dialog';
import { Icon } from '../../ui/components/icon';
import { RadioCard } from '../../ui/components/radio-card';
import { SegmentedControl } from '../../ui/components/segmented';
import { errorReason, failedPathText, ProjectOpError, useAppContext } from '../app-context';
import {
  ExportError,
  runExport,
  type ExportFormat,
  type ExportScope,
  type SheetRenderer,
} from './export-files';

export interface ExportDialogProps {
  open: boolean;
  onClose(): void;
  project: Project;
  /** The sheet as it is in the editor now, saved or not. */
  schema: SchemaFile;
  /** Draws a schema as a picture. Default: the real sheet drawn off screen; tests pass their own. */
  renderer?: SheetRenderer;
  /** Markdown: the contracts of `schema` from the session (`Session.contracts.readForExport`); see `runExport`. */
  readContracts?: () => Promise<ProjectResult<ContractsFile | null>>;
}

const SCOPES: ExportScope[] = ['currentDiagram', 'wholeProject'];
const FORMATS: ExportFormat[] = ['markdown', 'png', 'svg'];

const labelClass = 'text-caption text-muted';

// `import()`: the drawing code (html-to-image and the sheet) comes with the first picture, not with the
// start of the app (NFR-07, SSD-849). A load that fails is not kept here, the next export asks again.
const lazySheetRenderer: SheetRenderer = {
  png: async (job) => (await import('./sheet-image')).domSheetRenderer.png(job),
  svg: async (job) => (await import('./sheet-image')).domSheetRenderer.svg(job),
};

export function ExportDialog({
  open,
  onClose,
  project,
  schema,
  renderer = lazySheetRenderer,
  readContracts,
}: ExportDialogProps) {
  const { t } = useTranslation();
  const { storage, platform, settings, updateSettings } = useAppContext();
  const [scope, setScope] = useState<ExportScope>('currentDiagram');
  const [format, setFormat] = useState<ExportFormat>('markdown');
  const [chosen, setChosen] = useState(() => settings.exportFolders?.[project.dir]);
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  const folder = chosen ?? storage.join(project.dir, 'export');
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
      setFiles(
        await runExport({
          storage,
          project,
          schema,
          scope,
          format,
          folder,
          labels,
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
      if (cause.kind === 'load') {
        return `${t('export.result.failure')} ${t('export.result.loadFailed')}`;
      }
      if (cause.kind === 'render') return `${t('export.result.failure')} ${cause.path}`;
      // another project in the folder (SSD-799) or reserved words in a schema file (SSD-201): the file is not
      // damaged, the reason is told in its own words
      const refused = cause.cause instanceof ProjectOpError ? cause.cause.projectError : null;
      if (refused?.code === 'project_mismatch' || refused?.formatErrors?.every((e) => e.reserved))
        return `${t('export.result.failure')} ${errorReason(t, cause.cause)}`;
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
        if (!next && !busy) dismiss();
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
            disabled={busy}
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
              {folder}
            </span>
            <Button
              className="shrink-0"
              disabled={busy}
              onClick={() => void chooseFolder()}
              data-testid="export-choose-folder"
            >
              {t('export.chooseFolder')}
            </Button>
          </div>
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
