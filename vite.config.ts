import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { inlineConstantsPlugin } from './scripts/inline-constants.ts';
import { PATH_ALIASES } from './path-aliases.ts';

export const DEV_PORT = 1420;

const CONSTANTS_DIR = fileURLToPath(new URL('./src/common/constants', import.meta.url));

export default defineConfig({
  // The last one writes the values of the constant maps in place, so that the maps cost the page nothing.
  plugins: [react(), tailwindcss(), inlineConstantsPlugin(CONSTANTS_DIR)],
  clearScreen: false,
  // The sheet library needs only `c`, React 19 has its own: drops 1.7 KB gzip of React 17/18 code.
  resolve: { alias: { ...PATH_ALIASES, 'react-compiler-runtime': 'react/compiler-runtime' } },
  server: { port: DEV_PORT, strictPort: true },
  preview: { port: DEV_PORT, strictPort: true },
});
