import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Every test file with a browser is heavy; more at once than this makes all of them crawl.
    maxWorkers: 4,
    // Browser tests wait on real pages, which is slow while several files run at once.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
