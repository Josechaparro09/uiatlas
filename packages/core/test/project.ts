import { configSchema, type Project } from '../src/config.ts';

export function project(dir: string, config: Record<string, unknown> = {}): Project {
  const baseUrl = (config.baseUrl as string | undefined) ?? 'http://localhost:1';
  return { ...configSchema.parse({ version: '1', baseUrl, allow: [baseUrl], ...config }), dir };
}
