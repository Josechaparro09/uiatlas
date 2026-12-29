// Controls and steps as short text for a person or an assistant.
import type { Control, Expected, Step } from './schema.ts';

export type Controls = Map<string, Control>;

export const label = (controls: Controls, id: string) => {
  const control = controls.get(id);
  return `"${control?.name ?? control?.pattern ?? control?.description ?? id}"`;
};

export function stepText(step: Step, controls: Controls): string {
  if ('goto' in step) return `Go to ${step.goto}`;
  const of = (id: string) => {
    const kind = controls.get(id)?.kind;
    return kind ? `${label(controls, id)} (${kind})` : label(controls, id);
  };
  const where = inRow(step.row);
  if ('click' in step) return `Click ${of(step.click)}${where}`;
  if ('fill' in step) return `Type "${step.example}" in ${of(step.fill)}${where}`;
  if ('select' in step) return `Choose "${step.option}" in ${of(step.select)}${where}`;
  return `Wait for ${of(step.waitFor)}${where}`;
}

const inRow = (row: string | undefined) => (row === undefined ? '' : ` in the row of "${row}"`);

export const listed = (texts: string | string[] | undefined): string[] => (texts === undefined ? [] : [texts].flat());

const quoted = (texts: string[]) => texts.map((text) => `"${text}"`).join(' and ');

export function expectText({ visible, row, text, gone, still }: Expected, controls: Controls): string {
  const shown = listed(text);
  const gones = listed(gone);
  const kept = listed(still);
  const where = row === undefined ? 'the page' : `the row or card of "${row}"`;
  return [
    ...(visible ? [`${label(controls, visible)} appears${inRow(row)}`] : []),
    ...(shown.length ? [`${where} shows ${quoted(shown)}`] : []),
    ...(gones.length ? [`${quoted(gones)} ${gones.length === 1 ? 'is' : 'are'} gone`] : []),
    ...(kept.length ? [`${where} still shows ${quoted(kept)}`] : []),
  ].join(' and ');
}

export function reachText(reach: Step[], controls: Controls): string {
  return reach
    .map((step) => {
      if ('goto' in step) return `go to ${step.goto}`;
      if ('click' in step) return `click ${label(controls, step.click)}`;
      if ('fill' in step) return `type in ${label(controls, step.fill)}`;
      if ('select' in step) return `choose "${step.option}" in ${label(controls, step.select)}`;
      return `wait for ${label(controls, step.waitFor)}`;
    })
    .join(' > ');
}

// The control a step acts on; "goto" steps act on none.
export function targetOf(step: Step): string | undefined {
  if ('click' in step) return step.click;
  if ('fill' in step) return step.fill;
  if ('select' in step) return step.select;
  if ('waitFor' in step) return step.waitFor;
  return undefined;
}
