import type { z } from 'zod';
import { readJson, type JsonNode } from './json-reader.ts';
import * as messages from './messages.ts';
import { flowSchema, notesSchema, screenSchema, stepSchemas, type Flow, type Notes, type Screen } from './schema.ts';
import { formatPath, positionAt, sources, type Path, type Problem } from './source.ts';

export type ParseResult<T> = { ok: true; value: T } | { ok: false; problems: Problem[] };

export function parseFlow(text: string, file: string): ParseResult<Flow> {
  return parseFile(flowSchema, 'flow', text, file);
}

export function parseScreen(text: string, file: string): ParseResult<Screen> {
  return parseFile(screenSchema, 'screen', text, file);
}

export function parseNotes(text: string, file: string): ParseResult<Notes> {
  return parseFile(notesSchema, 'notes', text, file);
}

export function parseFile<T extends object>(schema: z.ZodType<T>, what: string, text: string, file: string): ParseResult<T> {
  const read = readJson(text);
  if (!read.ok) {
    const message = `The file is not valid JSON: ${read.reason}. Fix the text at this position.`;
    return { ok: false, problems: [{ file, path: '', ...read.at, message }] };
  }
  const { root } = read;
  const checked = schema.safeParse(root.value);
  const problems: Problem[] = [
    ...read.duplicates.map(({ path, at }) => ({
      file,
      path: formatPath(path),
      ...at,
      message: messages.duplicateKeyMessage(path.at(-1)!),
    })),
    ...schemaProblems(checked.error?.issues ?? [], root, what, file),
  ];
  if (!checked.success || problems.length > 0) {
    return { ok: false, problems: problems.sort((a, b) => a.line - b.line || a.column - b.column) };
  }
  sources.set(checked.data, { file, root });
  return { ok: true, value: checked.data };
}

// Zod reports union failures in several shapes, so every faulty step is checked again here
// against the schema of the action it was written with.
function schemaProblems(issues: z.core.$ZodIssue[], root: JsonNode, what: string, file: string): Problem[] {
  const faultySteps = new Map<string, Path>();
  const problems: Problem[] = [];
  for (const issue of issues) {
    const step = stepPathOf(issue.path as Path);
    // A check of our own says what is wrong itself.
    if (step && !(issue.code === 'custom' && issue.params?.said)) faultySteps.set(formatPath(step), step);
    else problems.push(...toProblems(issue, [], root, what, file));
  }
  for (const path of faultySteps.values()) {
    const step = nodeAt(root, path)!;
    const actions = Object.entries(stepSchemas).filter(([action]) => step.members?.has(action));
    if (actions.length !== 1) {
      const message = messages.actionMessage(path, what);
      problems.push({ file, path: formatPath(path), ...step.at, message });
      continue;
    }
    const [, schema] = actions[0]!;
    const inner = schema.safeParse(step.value).error?.issues ?? [];
    problems.push(...inner.flatMap((issue) => toProblems(issue, path, root, what, file)));
  }
  return problems;
}

function stepPathOf(path: Path): Path | undefined {
  if (path[0] === 'steps' && path.length >= 2) return path.slice(0, 2);
  if (path[0] === 'checks' && path[2] === 'steps' && path.length >= 4) return path.slice(0, 4);
  if (path[0] === 'controls' && path[2] === 'reach' && path.length >= 4) return path.slice(0, 4);
  return undefined;
}

function toProblems(issue: z.core.$ZodIssue, prefix: Path, root: JsonNode, what: string, file: string): Problem[] {
  const path = [...prefix, ...(issue.path as Path)];
  const problem = (at: Path, message: string): Problem => ({
    file,
    path: formatPath(at),
    ...positionAt(root, at),
    message,
  });

  if (issue.code === 'unrecognized_keys') {
    return issue.keys.map((key) => {
      const keyAt = nodeAt(root, path)!.members!.get(key)!.keyAt;
      return { ...problem([...path, key], messages.unknownKeyMessage([...path, key], what)), ...keyAt };
    });
  }
  const message = issue.code === 'custom' && issue.params?.said ? messages.saidMessage(path, what, issue.message) : nodeAt(root, path) ? messages.invalidMessage(path, what) : messages.missingMessage(path, what);
  return [problem(path, message)];
}

function nodeAt(root: JsonNode, path: Path): JsonNode | undefined {
  let node: JsonNode | undefined = root;
  for (const part of path) {
    node = typeof part === 'number' ? node?.items?.[part] : node?.members?.get(part)?.node;
  }
  return node;
}
