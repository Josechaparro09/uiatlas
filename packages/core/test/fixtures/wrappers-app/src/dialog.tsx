import { Dialog, DialogContent, DialogTrigger } from './ui';
import * as SelectPrimitive from './primitive';

export function Select({ label }: { label: string }) {
  return (
    <SelectPrimitive.Root>
      <SelectPrimitive.Trigger aria-label={label}>
        <SelectPrimitive.Value />
      </SelectPrimitive.Trigger>
    </SelectPrimitive.Root>
  );
}

export function NewOrder() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button>New order</button>
      </DialogTrigger>
      <DialogContent>
        <Select label="Status" />
      </DialogContent>
    </Dialog>
  );
}
