/** Which TypeScript files no `tsc` run of the `typecheck` script takes into its program. */
import path from 'node:path';
import ts from 'typescript';

const DEFAULT_CONFIG = 'tsconfig.json';
const TSC_RUN = /^tsc --noEmit(?: -p (\S+))?$/;

// A command this cannot read fails, so that a new form of the script is not taken as "covers nothing"
function configsOf(command: string): string[] {
  return command.split('&&').map((run) => {
    const match = TSC_RUN.exec(run.trim());

    if (match === null) {
      throw new Error(`Cannot read the typecheck command: ${run.trim()}`);
    }

    return match[1] ?? DEFAULT_CONFIG;
  });
}

function filesOf(configPath: string): string[] {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic) {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );

  if (parsed === undefined || parsed.errors.length > 0) {
    throw new Error(`Cannot parse ${configPath}`);
  }

  return parsed.fileNames.map((file) => path.resolve(file));
}

/** `files` and the configs named by `command` are relative to `root`. */
export function findUncheckedFiles(root: string, command: string, files: string[]): string[] {
  const checked = new Set(configsOf(command).flatMap((config) => filesOf(path.join(root, config))));

  return files.filter((file) => !checked.has(path.resolve(root, file)));
}
