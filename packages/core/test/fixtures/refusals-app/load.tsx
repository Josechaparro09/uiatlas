// What load.js does, as it would be written in components.
export default function Load({ form, RadioGroup, Text }: any) {
  const validate = (v: any) => ({
    unit: v.load === 'Sealed box' ? (/^SB-\d{3}$/.test(v.unit) ? null : 'Not valid') : /^ZZ\d{2}$/.test(v.unit) ? null : 'Not valid',
  });
  return (
    <form onSubmit={form.onSubmit(validate)}>
      <RadioGroup label="Load type" {...form.getInputProps('load')} />
      <Text label="Container number" {...form.getInputProps('unit')} />
    </form>
  );
}
