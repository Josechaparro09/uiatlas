import type { Expected, Flow, Screen, Step } from './schema.ts';
import { formatPath, positionAt, sources, type Path, type Problem } from './source.ts';

export function checkMap({ screens, flows }: { screens: Screen[]; flows: Flow[] }): Problem[] {
  const problems: Problem[] = [];
  const report = (owner: Screen | Flow, fallback: string, path: Path, message: string, warning?: boolean) => {
    const source = sources.get(owner);
    const position = source ? positionAt(source.root, path) : { line: 1, column: 1 };
    problems.push({ file: source?.file ?? fallback, path: formatPath(path), ...position, message, ...(warning ? { warning } : {}) });
  };
  const fileOf = (owner: Screen | Flow, fallback: string) => sources.get(owner)?.file ?? fallback;

  const controls = new Map<string, { roles: string[]; incomplete: boolean; file: string }>();
  for (const screen of screens) {
    const fallback = `screens/${screen.id}.json`;
    screen.controls.forEach((control, index) => {
      const first = controls.get(control.id);
      if (!first) {
        controls.set(control.id, { roles: control.roles, incomplete: control.rolesIncomplete ?? false, file: fileOf(screen, fallback) });
        return;
      }
      const message = `The control id "${control.id}" is already used in ${first.file}. Give each control its own id.`;
      report(screen, fallback, ['controls', index, 'id'], message);
    });
  }

  const checkReference = (
    owner: Screen | Flow,
    fallback: string,
    { id, path, subject }: { id: string; path: Path; subject: string },
    roles: string[],
    advice: string,
  ) => {
    const control = controls.get(id);
    if (!control) {
      report(owner, fallback, path, `${subject} uses the control "${id}", which no screen lists. Add it to a screen or fix the id.`);
      return;
    }
    for (const role of roles.filter((role) => !control.roles.includes(role))) {
      if (control.incomplete) {
        const message = `${subject} uses the control "${id}", which the map has not seen for the role "${role}" (its roles are incomplete). The browser decides.`;
        report(owner, fallback, path, message, true);
      } else report(owner, fallback, path, `${subject} uses the control "${id}", but the role "${role}" is not allowed to use it. ${advice}`);
    }
  };

  const screenIds = new Set(screens.map((screen) => screen.id));
  for (const screen of screens) {
    screen.controls.forEach((control, controlIndex) => {
      control.alsoOn?.forEach((other, index) => {
        if (screenIds.has(other) && other !== screen.id) return;
        const why = other === screen.id ? 'which is the screen that lists it' : 'which does not exist';
        const message = `The control "${control.id}" says it is also on the screen "${other}", ${why}.`;
        report(screen, `screens/${screen.id}.json`, ['controls', controlIndex, 'alsoOn', index], message);
      });
      control.reach?.forEach((step, index) => {
        const used = reference(step);
        if (!used) return;
        const path = ['controls', controlIndex, 'reach', index, used.key];
        const subject = `Step ${index + 1} to reach "${control.id}"`;
        checkReference(screen, `screens/${screen.id}.json`, { id: used.id, path, subject }, control.roles, 'Change the roles of one of the two controls.');
      });
    });
  }

  const flowFiles = new Map<string, string>();
  for (const flow of flows) {
    const fallback = `flows/${flow.id}.json`;
    const first = flowFiles.get(flow.id);
    if (first === undefined) flowFiles.set(flow.id, fileOf(flow, fallback));
    else report(flow, fallback, ['id'], `The flow id "${flow.id}" is already used in ${first}. Give each flow its own id.`);

    const inSteps = (steps: Step[], at: Path, subject: (number: number) => string) =>
      steps.flatMap((step, index) => {
        const used = reference(step);
        return used ? [{ ...used, path: [...at, 'steps', index, used.key], subject: subject(index + 1) }] : [];
      });
    const inExpect = ({ visible }: Expected, at: Path, subject: string) =>
      visible ? [{ id: visible, path: [...at, 'expect', 'visible'], subject }] : [];
    const references = [
      ...inSteps(flow.steps, [], (number) => `Step ${number}`),
      ...inExpect(flow.expect, [], 'The expected result'),
      ...(flow.checks ?? []).flatMap((check, index) => [
        ...inSteps(check.steps ?? [], ['checks', index], (number) => `Check ${index + 1}, step ${number}`),
        ...inExpect(check.expect, ['checks', index], `The expected result of check ${index + 1}`),
      ]),
    ];

    for (const used of references) {
      checkReference(flow, fallback, used, [flow.role], 'Change the role of the flow or of the control.');
    }
  }
  return problems;
}

// The control a step acts on; "goto" steps act on none.
function reference(step: Step): { key: string; id: string } | undefined {
  if ('click' in step) return { key: 'click', id: step.click };
  if ('fill' in step) return { key: 'fill', id: step.fill };
  if ('select' in step) return { key: 'select', id: step.select };
  if ('waitFor' in step) return { key: 'waitFor', id: step.waitFor };
  return undefined;
}
