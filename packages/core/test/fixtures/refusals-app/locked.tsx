export default function Locked({ Item, Input }: any) {
  return (
    <form>
      <Item name="code" label="Voucher code" rules={[{ pattern: /^VC-\d{3}$/ }, { validator: async (_: unknown, value: string) => { if (value && !/^VC-\d{3}$/.test(value)) throw new Error('No'); } }]}>
        <Input />
      </Item>
      <Item name="holder" label="Holder name">
        <Input />
      </Item>
      <button>Redeem voucher</button>
    </form>
  );
}
