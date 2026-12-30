import { useState } from 'react';
import type { ExportState } from '@/common/types/features/export/export-dialog';
import type { ExportFormat, ExportScope } from '@/common/types/features/export/export-files';
import { EXPORT_SCOPE } from '@/common/constants/features/export/export-scope';
import { EXPORT_FORMAT } from '@/common/constants/features/export/export-format';

export function useExportState(savedFolder: string | undefined): ExportState {
  const [scope, setScope] = useState<ExportScope>(EXPORT_SCOPE.currentDiagram);
  const [format, setFormat] = useState<ExportFormat>(EXPORT_FORMAT.markdown);
  const [chosen, setChosen] = useState(savedFolder);
  const [hasUnsavedChanges, setUnsaved] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  return {
    scope,
    setScope,
    format,
    setFormat,
    chosen,
    setChosen,
    hasUnsavedChanges,
    setUnsaved,
    isBusy,
    setBusy,
    files,
    setFiles,
    error,
    setError,
  };
}
