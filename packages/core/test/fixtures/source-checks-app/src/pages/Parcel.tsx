import { Form } from './kit';

export default function Parcel() {
  return (
    <Form>
      <Form.Item name="doc" label="Parcel tracking number" rules={[{ pattern: /^PK-\d{5}-XZ$/, message: 'Not a tracking number' }]}>
        <input />
      </Form.Item>
      <button>Find parcel</button>
    </Form>
  );
}
