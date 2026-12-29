import type { Path } from './source.ts';

const ACTIONS = '"goto", "click", "fill", "select" or "waitFor"';
const AN_ID = 'lowercase words separated by dots or hyphens, such as "users.new"';
const A_PATH = 'a path that starts with "/", such as "/users"';

const HINTS: Record<string, string> = {
  version: 'the text "1"',
  id: AN_ID,
  click: AN_ID,
  fill: AN_ID,
  select: AN_ID,
  waitFor: AN_ID,
  visible: AN_ID,
  goto: A_PATH,
  start: A_PATH,
  path: A_PATH,
  goal: 'a short sentence',
  title: 'the title of the screen',
  role: 'the name of a role, such as "admin"',
  roles: 'a list with at least one role name',
  status: '"draft" or "approved"',
  steps: 'a list with at least one step',
  controls: 'a list of controls',
  expect: 'an object with at least one of "visible", "text" and "gone" ("still" alone does not show that a task worked; "row" goes with "visible", "text" or "still"), such as {"visible": "users.created-message"}',
  checks: 'a list with at least one check, such as [{"goto": "/history", "expect": {"text": "Order saved"}}]',
  still: 'a text that should be on the page before and after the task, or a list of them',
  row: 'a text that the row or card contains',
  text: 'a text that the page should show, or a list of them',
  gone: 'a text that should no longer be on the page, or a list of them',
  example: 'the text to type',
  option: 'the choice to select',
  effect: '"read" or "write"',
  instruction: 'a short sentence',
  kind: '"button", "link", "textbox", "checkbox", "combobox", "menuitem", "date" or "other"',
  name: 'the visible label, or null when the control has none',
  pattern: 'the label with each part that is data in braces, such as "Actions for {customer}"',
  origin: '"observed", "inferred" or "confirmed"',
  reach: 'a list of steps',
  source: 'an object with "file" and "line"',
  file: 'the path of a source file',
  description: 'a short sentence',
  guide: 'true or false',
  rolesIncomplete: 'true or false',
  alsoOn: 'a list of screen ids',
  line: 'a line number starting at 1',
};

// Keys of config.json; some share a name with a key of a map file but take something else.
const CONFIG_HINTS: Record<string, string> = {
  baseUrl: 'the address of the running app, such as "http://localhost:3000"',
  allow: 'a list of origins, such as ["http://localhost:3000"]',
  source: 'a list of folders or files, such as ["../src"]',
  routes: 'a list of paths that start with "/"',
  writes: '"block" or "allow"',
  reset: 'an object such as {"method": "POST", "path": "/api/reset"}',
  method: '"POST", "PUT", "PATCH", "DELETE" or "GET"',
  query: 'an object of text values, such as {"role": "admin"}',
  storageState: 'the path of a saved browser state file',
  components: 'an object such as {"MyButton": "button"}',
  values: 'an object from a control id or label to the text to type or choose, such as {"Access code": "1234"}',
  limits: 'an object with "actions", "depth" and "seconds"',
  actions: 'a whole number of 1 or more',
  depth: 'a whole number of 1 or more',
  seconds: 'a number greater than 0',
  browser: '"chrome", "msedge" or "chromium"',
  roles: 'an object such as {"admin": {"query": {"role": "admin"}}}',
};

const NOTES_HINTS: Record<string, string> = {
  controls: 'an object such as {"users.unnamed-1": {"id": "users.help"}}',
  unreached: 'a list of objects with "file", "kind", "name" and "reason"',
  reason: 'a short sentence',
  nameExpression: 'the expression that computes the name',
};

const CHECK_EXPECT = 'an object with at least one of "visible", "text", "gone" and "still" ("row" goes with "visible", "text" or "still"), such as {"text": "Order saved"}';

function subject(path: Path, what: string): { name: string; field: Path } {
  if (path[0] === 'checks' && typeof path[1] === 'number') {
    const check = `Check ${path[1] + 1}`;
    if (path[2] === 'steps' && typeof path[3] === 'number') return { name: `${check}, step ${path[3] + 1}`, field: path.slice(4) };
    return { name: check, field: path.slice(2) };
  }
  if (path[0] === 'steps' && typeof path[1] === 'number') {
    return { name: `Step ${path[1] + 1}`, field: path.slice(2) };
  }
  if (path[0] === 'controls' && typeof path[1] === 'number') {
    const control = `Control ${path[1] + 1}`;
    if (path[2] === 'reach' && typeof path[3] === 'number') {
      return { name: `${control}, reach step ${path[3] + 1}`, field: path.slice(4) };
    }
    return { name: control, field: path.slice(2) };
  }
  if (path[0] === 'unreached' && typeof path[1] === 'number') return { name: `Unreached entry ${path[1] + 1}`, field: path.slice(2) };
  return { name: `The ${what}`, field: path };
}

function hintFor(field: Path, what?: string, path: Path = []): string {
  const key = field.findLast((part) => typeof part === 'string') ?? '';
  if (path[0] === 'checks' && key === 'expect') return CHECK_EXPECT;
  const extra = what === 'config' ? CONFIG_HINTS : what === 'notes' ? NOTES_HINTS : {};
  const hints: Record<string, string> = { ...HINTS, ...extra };
  return (Object.hasOwn(hints, key) && hints[key]) || 'a valid value';
}

export function missingMessage(path: Path, what: string): string {
  const { name, field } = subject(path, what);
  const key = field.join('.');
  if (key === 'example') return `${name} fills a field but has no "example" value. Add "example" with ${hintFor(field)}.`;
  if (key === 'option') return `${name} chooses from a list but has no "option" value. Add "option" with ${hintFor(field)}.`;
  return `${name} has no "${key}" value. Add "${key}" with ${hintFor(field, what, path)}.`;
}

export function invalidMessage(path: Path, what: string): string {
  const { name, field } = subject(path, what);
  if (field.length === 0) return `${name} must be a JSON object written between { and }.`;
  return `${name} has a wrong "${field.join('.')}" value. Use ${hintFor(field, what, path)}.`;
}

// What a check of the schema says for itself, after the name of the check it is about.
export function saidMessage(path: Path, what: string, message: string): string {
  return path[0] === 'checks' ? `${subject(path, what).name} ${message}` : message;
}

export function unknownKeyMessage(path: Path, what: string): string {
  const { name, field } = subject(path, what);
  return `${name} has an unknown key "${field.join('.')}". Remove it or check the spelling.`;
}

export function actionMessage(path: Path, what: string): string {
  return `${subject(path, what).name} must have exactly one of ${ACTIONS}. Keep one action per step.`;
}

export function duplicateKeyMessage(key: string | number): string {
  return `The key "${key}" appears twice in the same object. Remove one of them.`;
}
