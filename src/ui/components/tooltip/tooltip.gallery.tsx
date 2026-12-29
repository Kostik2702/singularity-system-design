import type { GalleryDefinition } from '@/common/types/ui/gallery';
import { Button } from '@/ui/components/button';
import { Tooltip } from './tooltip';

// Подсказка рисуется на месте и сверху от кнопки: отступ резервирует для неё место.
const slot = 'px-10 pt-10';

const gallery: GalleryDefinition = {
  title: 'Tooltip',
  examples: [
    {
      name: 'открыта / normal',
      render: () => (
        <div className={slot}>
          <Tooltip inline open content="Undo last change">
            <Button>Undo</Button>
          </Tooltip>
        </div>
      ),
    },
    {
      name: 'открыта / hover',
      render: () => (
        <div className={slot}>
          <Tooltip inline open content="Undo last change">
            <Button data-preview-hover>Undo</Button>
          </Tooltip>
        </div>
      ),
    },
    {
      name: 'открыта / focus',
      render: () => (
        <div className={slot}>
          <Tooltip inline open content="Undo last change">
            <Button data-preview-focus>Undo</Button>
          </Tooltip>
        </div>
      ),
    },
    {
      name: 'открыта / disabled',
      render: () => (
        <div className={slot}>
          <Tooltip inline open content="Nothing to undo">
            <Button disabled>Undo</Button>
          </Tooltip>
        </div>
      ),
    },
  ],
};

export default gallery;
