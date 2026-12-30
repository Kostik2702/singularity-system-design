import type { GalleryDefinition } from '@/common/types/ui/gallery';
import { Button } from '@/ui/components/button';
import { Dialog } from './dialog';

const props = {
  isInline: true,
  open: true,
  title: 'Delete sheet',
  description: 'The sheet and all its nodes will be removed.',
} as const;

const gallery: GalleryDefinition = {
  title: 'Dialog',
  examples: [
    {
      name: 'открыт / normal',
      render: () => (
        <Dialog
          {...props}
          actions={
            <>
              <Button variant="quiet">Cancel</Button>
              <Button variant="primary">Delete</Button>
            </>
          }
        />
      ),
    },
    {
      name: 'открыт / hover',
      render: () => (
        <Dialog
          {...props}
          actions={
            <>
              <Button variant="quiet" data-preview-hover>
                Cancel
              </Button>
              <Button variant="primary" data-preview-hover>
                Delete
              </Button>
            </>
          }
        />
      ),
    },
    {
      name: 'открыт / focus',
      render: () => (
        <Dialog
          {...props}
          actions={
            <>
              <Button variant="quiet">Cancel</Button>
              <Button variant="primary" data-preview-focus>
                Delete
              </Button>
            </>
          }
        />
      ),
    },
    {
      name: 'открыт / disabled',
      render: () => (
        <Dialog
          {...props}
          actions={
            <>
              <Button variant="quiet">Cancel</Button>
              <Button variant="primary" disabled>
                Delete
              </Button>
            </>
          }
        />
      ),
    },
    {
      name: 'открыт / size lg (600px)',
      render: () => (
        <Dialog
          {...props}
          size="lg"
          actions={
            <>
              <Button variant="quiet">Cancel</Button>
              <Button variant="primary">Delete</Button>
            </>
          }
        />
      ),
    },
  ],
};

export default gallery;
