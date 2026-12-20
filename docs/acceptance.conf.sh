#!/bin/bash
# sys-design-app config for the shared acceptance library (singularity/tools/acceptance/acc-lib.sh).
# Use: export ACC_S=<working folder> ACC_PORT=<port from the brief> ACC_PROJECT_CONF=<this file>, then `source acc-lib.sh`.
# shellcheck disable=SC2034  # the variables are read by acc-lib.sh
# acc-lib.sh sources this file with `.`, so it must be valid bash.

# Required. The working folder of the lead/tester (copies and logs/ go here). The brief issues it; it is not hard-wired here.
: "${ACC_S:?set ACC_S - the acceptance working folder from the Environment section of the brief}"

# The repository root: derived from the location of this file (docs/ is one level below the root), so no user path is
# written here. An ACC_REPO already set in the environment wins (for example when this file is copied elsewhere).
: "${ACC_REPO:=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)}"

# NOT set here: ACC_PORT. The port of the acceptance dev server is issued by the brief (an environment variable with no
# default; the port of the lead application is never taken). acc-lib.sh refuses in port_free/pw/pwsetup when it is unset.

# Paths from the repository that are put into a copy as a symbolic link. `npm test` (vitest run --dir src) needs only
# node_modules; src-tauri/target (Rust build output) is not needed by any JS test, so it is neither linked nor copied.
ACC_LINK_DEPS="node_modules"

# What rsync does not copy in copy_tree (names/patterns separated by spaces). .git is always excluded.
# Playwright output folders are excluded because Playwright empties them in the copy and copy_inputs_intact would report a changed input.
ACC_COPY_EXCLUDES="node_modules target dist .vite-cache test-results playwright-report blob-report"

# The end-to-end stand of the project: called by pwsetup INSIDE the copy, writes the configs for the port of the brief.
acc_pwsetup() {
  : "${ACC_PORT:?set ACC_PORT - the port from the brief}"
  cat > vite.acc.config.mjs <<EOV
import { mergeConfig } from 'vite';
import base from './vite.config.ts';
export default mergeConfig(base, { cacheDir: import.meta.dirname + '/.vite-cache', server: { port: $ACC_PORT, strictPort: true } });
EOV
  cat > playwright.acc.config.ts <<EOP
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e',
  use: { baseURL: 'http://localhost:$ACC_PORT' },
  webServer: { command: 'npx vite --config vite.acc.config.mjs', url: 'http://localhost:$ACC_PORT', reuseExistingServer: false },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
EOP
}
