import { Form } from './kit';

const LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';
const codeOk = (value: string) => {
  const found = /^(\d{8})([A-Z])$/.exec(value);
  return !!found && LETTERS[Number(found[1]) % 23] === found[2];
};

export default function Member() {
  return (
    <Form>
      <Form.Item name="doc" label="Member code" rules={[{ validator: (_: unknown, value: string) => (codeOk(value) ? Promise.resolve() : Promise.reject(new Error('Not a member code'))) }]}>
        <input />
      </Form.Item>
      <button>Join club</button>
    </Form>
  );
}
