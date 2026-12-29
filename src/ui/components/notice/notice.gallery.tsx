import type { GalleryDefinition } from '../../../common/types/ui/gallery';
import type { NoticeTone, NoticeView } from '../../../common/types/ui/notice';
import { Button } from '../button';
import { Notice } from './notice';

const tones: { tone: NoticeTone; text: string }[] = [
  { tone: 'danger', text: 'Could not save the project. Check that the folder is writable.' },
  { tone: 'warning', text: 'The path should start with a slash.' },
  { tone: 'info', text: 'Contracts are read-only in this view.' },
  { tone: 'neutral', text: 'This contract is not filled in yet.' },
];

const views: NoticeView[] = ['bar', 'inline', 'panel'];

const gallery: GalleryDefinition = {
  title: 'Notice',
  examples: [
    {
      name: 'warning / bar with a button',
      render: () => (
        <div className="w-120 max-w-full">
          <Notice
            tone="warning"
            view="bar"
            actions={<Button size="xs">Save diagram</Button>}
            onDismiss={() => {}}
            dismissLabel="Dismiss"
          >
            The diagram was removed from the project outside this window.
          </Notice>
        </div>
      ),
    },
    ...views.flatMap((view) =>
      tones.map(({ tone, text }) => ({
        name: `${tone} / ${view}`,
        render: () => (
          <div className="w-120 max-w-full">
            <Notice
              tone={tone}
              view={view}
              title={view === 'panel' ? <h3>Contracts file is unavailable</h3> : undefined}
              actions={
                view === 'panel' ? (
                  <>
                    <Button>Retry</Button>
                    <Button variant="quiet">Back</Button>
                  </>
                ) : undefined
              }
              onDismiss={view === 'bar' ? () => {} : undefined}
              dismissLabel={view === 'bar' ? 'Dismiss' : undefined}
            >
              {text}
            </Notice>
          </div>
        ),
      })),
    ),
  ],
};

export default gallery;
