import type { GalleryDefinition } from '../../../common/types/ui/gallery';
import { IconButton } from './icon-button';
import { CONTROL_SIZE_PX } from './size';

const sizes = [CONTROL_SIZE_PX.sm, CONTROL_SIZE_PX.xs] as const;

const gallery: GalleryDefinition = {
  title: 'IconButton',
  examples: [
    ...sizes.flatMap((size) => [
      {
        name: `${size} / normal`,
        render: () => <IconButton icon="settings" aria-label="Settings" size={size} />,
      },
      {
        name: `${size} / hover`,
        render: () => (
          <IconButton icon="settings" aria-label="Settings" size={size} data-preview-hover />
        ),
      },
      {
        name: `${size} / focus`,
        render: () => (
          <IconButton icon="settings" aria-label="Settings" size={size} data-preview-focus />
        ),
      },
      {
        name: `${size} / disabled`,
        render: () => <IconButton icon="settings" aria-label="Settings" size={size} disabled />,
      },
    ]),
    {
      name: 'radius sm',
      render: () => (
        <IconButton icon="settings" aria-label="Settings" variant="default" radius="sm" />
      ),
    },
    {
      name: 'variant default',
      render: () => <IconButton icon="plus" aria-label="Add" variant="default" />,
    },
    {
      name: 'variant primary',
      render: () => <IconButton icon="save" aria-label="Save" variant="primary" />,
    },
    {
      name: 'variant danger',
      render: () => <IconButton icon="close" aria-label="Delete" variant="danger" />,
    },
  ],
};

export default gallery;
