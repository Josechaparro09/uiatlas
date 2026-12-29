// How many random wizards of rules are completed:
//   node test/forms/measure.ts [first] [count] [source|none]
import { launchBrowser } from '../../src/index.ts';
import { walk } from './walk.ts';

const [first = '1', count = '300', mode = 'source'] = process.argv.slice(2);
const browser = await launchBrowser();
const seeds = Array.from({ length: Number(count) }, (_, at) => Number(first) + at);
const failed: string[] = [];
let done = 0;
const started = Date.now();
const pending = [...seeds];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let seed = pending.shift(); seed !== undefined; seed = pending.shift()) {
      const result = await walk(browser, seed, mode === 'source').catch((error: Error) => ({ done: false, failing: `error ${error.message.split('\n')[0]}` }));
      if (result.done) done++;
      else failed.push(`${seed}: ${result.failing}`);
    }
  }),
);
await browser.close();
console.log(failed.sort((a, b) => parseInt(a) - parseInt(b)).join('\n'));
console.log(`${mode}: ${done}/${seeds.length} completed (${((100 * done) / seeds.length).toFixed(1)}%) in ${Math.round((Date.now() - started) / 1000)}s`);
