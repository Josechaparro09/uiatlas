const RANK: Record<string, number> = {};
let next = 10;
for (const letter of 'ABC') RANK[letter] = next++;

export function ranked(value: string) {
  return RANK[value] > 10;
}
