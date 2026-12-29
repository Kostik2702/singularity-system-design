import { useState } from 'react';
import type { GalleryExampleBodyProps } from '@/common/types/ui/gallery';
import { Button } from '@/ui/components/button';

/**
 * A modal Radix example hides the page from assistive technology and blocks scrolling, so it is
 * mounted only by a button.
 */
export function ExampleBody({ example, label }: GalleryExampleBodyProps) {
  const [shown, setShown] = useState(false);

  function handleToggle() {
    setShown((value) => !value);
  }

  if (!example.overlay) {
    return <>{example.render()}</>;
  }

  return (
    <>
      {shown ? example.render() : null}
      <Button data-gallery-show={label} onClick={handleToggle}>
        {shown ? 'Hide' : 'Show'}
      </Button>
    </>
  );
}
