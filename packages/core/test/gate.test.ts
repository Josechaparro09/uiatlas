import { expect, test } from 'vitest';
import { dataGate } from '../src/explore/gate.ts';

const pause = () => new Promise((done) => setTimeout(done, 20));

test('without a reset, replays run side by side until one writes, which then runs alone', async () => {
  const gate = dataGate(4);
  let looking = 0;
  let most = 0;
  const seen: number[] = [];
  const replay = (writes: boolean) =>
    gate(async (write) => {
      most = Math.max(most, ++looking);
      await pause();
      if (writes) {
        looking--;
        await write();
        seen.push(looking++);
        await pause();
      }
      looking--;
    });
  await Promise.all([replay(false), replay(true), replay(false), replay(true)]);
  expect(most).toBeGreaterThan(1);
  expect(seen).toEqual([0, 0]);
});
