import type { ReactNode } from 'react';
import { Button, type ButtonVariant } from './button';

const variants: ButtonVariant[] = ['primary', 'default', 'quiet', 'danger'];

const gallery: {
  title: string;
  examples: { name: string; render: () => ReactNode }[];
} = {
  title: 'Button',
  examples: variants.flatMap((variant) => [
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
};

export default gallery;
