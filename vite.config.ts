import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export const DEV_PORT = 1420;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  // The sheet library needs only `c`, React 19 has its own: drops 1.7 KB gzip of React 17/18 code.
  resolve: { alias: { 'react-compiler-runtime': 'react/compiler-runtime' } },
  server: { port: DEV_PORT, strictPort: true },
  preview: { port: DEV_PORT, strictPort: true },
});
