import { useState } from 'react';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose } from './dialog';

export function Controlled({ onOpened }: { onOpened?: () => void }) {
  const [isOpen, setIsOpen] = useState(false);

  function handleOpen() {
    setIsOpen(true);
    onOpened?.();
  }

  return (
    <>
      <Button onClick={handleOpen}>Settings</Button>
      <Dialog
        open={isOpen}
        onOpenChange={setIsOpen}
        title="Settings"
        actions={
          <DialogClose asChild>
            <Button variant="primary">Done</Button>
          </DialogClose>
        }
      />
    </>
  );
}
