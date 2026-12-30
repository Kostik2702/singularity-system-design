import { useState } from 'react';
import { Button } from '@/ui/components/button';
import { Select } from '@/ui/components/select';
import { Dialog, DialogClose } from './dialog';

// As in the properties panel, where picking a list item opens a confirmation window.
export function FromSelect() {
  const [pending, setPending] = useState<string | null>(null);

  function handleOpenChange(isNext: boolean) {
    if (!isNext) {
      setPending(null);
    }
  }

  return (
    <>
      <Select
        label="Type"
        value="a"
        options={[
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
        ]}
        onValueChange={setPending}
      />
      <Dialog
        open={pending !== null}
        onOpenChange={handleOpenChange}
        title="Change type"
        actions={
          <>
            <DialogClose asChild>
              <Button variant="quiet">Cancel</Button>
            </DialogClose>
            <Button variant="danger" onClick={() => setPending(null)}>
              Change
            </Button>
          </>
        }
      />
    </>
  );
}
