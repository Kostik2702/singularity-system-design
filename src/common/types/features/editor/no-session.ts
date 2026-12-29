export type NoSessionKind = 'loading' | 'failed' | 'empty' | 'none-open';

export interface NoSessionProps {
  kind: NoSessionKind;
  /** What `loading` waits for: the project read from the disk, or a schema inside the open project. */
  target?: 'project' | 'schema';
  /** Only the `empty` kind has the button. */
  onCreateFirst?: () => void;
  onBack(): void;
}
