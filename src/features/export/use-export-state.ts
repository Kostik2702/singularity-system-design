import { useState } from 'react';
import type { ExportState } from '../../common/types/features/export/export-dialog';
import type { ExportFormat, ExportScope } from '../../common/types/features/export/export-files';
import { EXPORT_SCOPE } from '../../common/constants/features/export-scope';
import { EXPORT_FORMAT } from '../../common/constants/features/export-format';

/** What was chosen in the export window and how the last export ended. */
export function useExportState(savedFolder: string | undefined): ExportState {
  const [scope, setScope] = useState<ExportScope>(EXPORT_SCOPE.currentDiagram);
  const [format, setFormat] = useState<ExportFormat>(EXPORT_FORMAT.markdown);
  const [chosen, setChosen] = useState(savedFolder);
  const [unsaved, setUnsaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  return {
    scope,
    setScope,
    format,
    setFormat,
    chosen,
    setChosen,
    unsaved,
    setUnsaved,
    busy,
    setBusy,
    files,
    setFiles,
    error,
    setError,
  };
}
