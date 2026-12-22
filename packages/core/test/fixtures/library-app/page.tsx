import { AlertDialogAction, AlertDialogCancel, DialogTrigger, PopoverTrigger, Select, SelectTrigger } from 'some-library';
import { Card, Tabs, TabsTrigger } from './ui';

export function Page({ open }: any) {
  return (
    <main>
      <Tabs>
        <TabsTrigger value="sales">Sales</TabsTrigger>
      </Tabs>
      <DialogTrigger>Remove</DialogTrigger>
      <AlertDialogCancel>Keep</AlertDialogCancel>
      <AlertDialogAction>Yes, remove</AlertDialogAction>
      <PopoverTrigger asChild>
        <button>Filters</button>
      </PopoverTrigger>
      <PopoverTrigger asChild>
        <span>More</span>
      </PopoverTrigger>
      <Select aria-label="Period">
        <SelectTrigger />
      </Select>
      <Card onClick={open}>Open the summary</Card>
      <Card>Just text</Card>
    </main>
  );
}
