import type { GalleryDefinition } from '../../../common/types/ui/gallery';
import { COLOR_TOKENS } from './color-tokens';

const gallery: GalleryDefinition = {
  title: 'Color',
  examples: COLOR_TOKENS.map((token) => ({
    name: `--color-${token}`,
    render: () => (
      <div
        data-color-token={token}
        className="h-12 w-40 rounded-md border border-border"
        style={{ backgroundColor: `var(--color-${token})` }}
      />
    ),
  })),
};

export default gallery;
