/**
 * Every color token of src/ui/tokens/tokens.css. The gallery shows one swatch per name;
 * color-tokens.test.ts compares this list with the file, so a new token cannot go unshown.
 */
export const COLOR_TOKENS = [
  'canvas',
  'panel',
  'field',
  'node',
  'border',
  'grid',
  'edge',
  'scrim',
  'text',
  'muted',
  'faint',
  'accent',
  'accent-hover',
  'on-accent',
  'danger',
  'success',
  'warning',
  'note-bg',
  'note-border',
  'note-text',
  'node-client',
  'node-service',
  'node-database',
  'node-cache',
  'node-queue',
  'node-gateway',
  'node-external',
] as const;
