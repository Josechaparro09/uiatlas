// Which screen an address shows: the addresses of the records of one kind are one screen.
import { screenPath } from './identity.ts';

export interface Paths {
  // The screen path of an address, with ":id" where it names a record.
  shape(path: string): string;
  // Learns from the links the rows or cards of one list have.
  learn(current: string, links: string[]): void;
}

const split = (path: string) => path.split('/').filter(Boolean);
const isParameter = (segment: string) => segment.startsWith(':') || segment.startsWith('[') || segment === '*';

export const matchesPath = (pattern: string, path: string) => {
  const wanted = split(pattern);
  const given = split(path);
  return wanted.length === given.length && wanted.every((segment, index) => isParameter(segment) || segment === given[index]);
};

export function shaper(routes: string[] = [], configured: string[] = []): Paths {
  // The route with the most fixed parts is the one an address means.
  const fixed = (pattern: string) => split(pattern).filter((segment) => !isParameter(segment)).length;
  const patterns = routes.filter((route) => !route.includes('*')).sort((a, b) => fixed(b) - fixed(a));
  const learned = new Set<string>();
  const own = new Set(configured.map((route) => route.split('?')[0]!));
  return {
    shape(path) {
      const declared = patterns.find((pattern) => matchesPath(pattern, path));
      if (declared) return `/${split(declared).map((segment, index) => (isParameter(segment) ? ':id' : split(path)[index]!)).join('/')}`;
      const seen = own.has(path) ? undefined : [...learned].find((pattern) => matchesPath(pattern, path));
      return seen ?? screenPath(path);
    },
    learn(current, links) {
      const byShape = new Map<string, Set<string>>();
      for (const link of links) {
        const segments = split(link);
        // The first part names a section of the app, not a record.
        for (let index = 1; index < segments.length; index++) {
          const shape = `/${segments.map((segment, at) => (at === index ? ':id' : segment)).join('/')}`;
          byShape.set(shape, (byShape.get(shape) ?? new Set()).add(segments[index]!));
        }
      }
      for (const [shape, values] of byShape) {
        const all = [...values];
        const numbered = all.length >= 2 && all.every((value) => /\d/.test(value));
        // Words with hyphens under the list that shows them are the records of that list.
        const slugs = all.length >= 3 && shape === `${current.replace(/\/$/, '')}/:id` && all.every((value) => value.includes('-'));
        if (numbered || slugs) learned.add(shape);
      }
    },
  };
}
