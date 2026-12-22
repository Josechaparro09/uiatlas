import { describe, expect, test } from 'vitest';
import { jsonSchemas } from '../src/index.ts';

describe('jsonSchemas', () => {
  test('describes a flow file', () => {
    expect(jsonSchemas.flow).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['version', 'id', 'goal', 'role', 'status', 'start', 'steps', 'expect'],
      properties: { version: { type: 'string', const: '1' }, status: { enum: ['draft', 'approved'] } },
    });
  });

  test('describes a screen file', () => {
    expect(jsonSchemas.screen).toMatchObject({
      required: ['version', 'id', 'path', 'title', 'controls'],
      properties: { version: { const: '1' } },
    });
  });
});
