import { useState } from 'react';
import type { GalleryExampleBodyProps } from '@/common/types/ui/gallery';
import { Button } from '@/ui/components/button';

/**
 * A modal Radix example hides the page from assistive technology and blocks scrolling, so it is
 * mounted only by a button.
 */
export function ExampleBody({ example, label }: GalleryExampleBodyProps) {
  const [isShown, setShown] = useState(false);

  function handleToggle() {
    setShown((isPreviouslyShown) => !isPreviouslyShown);
  }

  if (!example.isOverlay) {
    return <>{example.render()}</>;
  }

  return (
    <>
      {isShown ? example.render() : null}
      <Button data-gallery-show={label} onClick={handleToggle}>
        {isShown ? 'Hide' : 'Show'}
      </Button>
    </>
  );
}
