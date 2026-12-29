import { FormGroup, FormSelect, NativeSelect, Tabs, Tab, TabTitleText, TabTitleIcon, Wizard, Modal, Confirm, Button, TagInput } from 'kit';
import { Form } from 'other-kit';

export function App({ rows }) {
  return (
    <main>
      <FormGroup label="Branch" fieldId="branch">
        <FormSelect id="branch" />
      </FormGroup>
      <NativeSelect label="Member" />
      <label htmlFor="size">Size</label>
      <NativeSelect id="size" />
      <Form.Group controlId="colour">
        <Form.Label>Colour</Form.Label>
        <Form.Select />
      </Form.Group>
      <FormGroup label="Tags" htmlFor="tags">
        <TagInput id="tags" />
      </FormGroup>
      <Tabs>
        <Tab title={<TabTitleText>Summary</TabTitleText>} />
        <Tab title={<><TabTitleIcon /> <TabTitleText>History</TabTitleText></>} />
      </Tabs>
      <Wizard footer={{ nextButtonText: 'Register loan' }} />
      <Modal primaryButtonText="Send notice" />
      <Confirm okText="Delete branch" />
      <Modal primaryButtonText="Archive" />
      <Button>Archive</Button>
    </main>
  );
}
