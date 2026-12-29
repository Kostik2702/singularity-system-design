import type { ButtonVariant } from '../../../common/types/ui/button';
import type { GalleryDefinition } from '../../../common/types/ui/gallery';
import { Button } from './button';

const variants: ButtonVariant[] = ['primary', 'default', 'quiet', 'danger'];

const gallery: GalleryDefinition = {
  title: 'Button',
  examples: [
    ...variants.flatMap((variant) => [
      { name: `${variant} / normal`, render: () => <Button variant={variant}>Label</Button> },
      {
        name: `${variant} / hover`,
        render: () => (
          <Button variant={variant} data-preview-hover>
            Label
          </Button>
        ),
      },
      {
        name: `${variant} / focus`,
        render: () => (
          <Button variant={variant} data-preview-focus>
            Label
          </Button>
        ),
      },
      {
        name: `${variant} / disabled`,
        render: () => (
          <Button variant={variant} disabled>
            Label
          </Button>
        ),
      },
    ]),
    { name: 'size xs', render: () => <Button size="xs">Label</Button> },
    {
      name: 'size xs / radius sm',
      render: () => (
        <Button size="xs" radius="sm">
          Label
        </Button>
      ),
    },
    { name: 'radius sm', render: () => <Button radius="sm">Label</Button> },
  ],
};

export default gallery;
