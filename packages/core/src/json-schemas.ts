import { z } from 'zod';
import { flowSchema, screenSchema } from './schema.ts';

export const jsonSchemas = {
  flow: z.toJSONSchema(flowSchema),
  screen: z.toJSONSchema(screenSchema),
};
