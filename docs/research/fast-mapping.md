# Mapping a web app in seconds: what exists (checked 2026-12-27)

Text marked **Inference** is reasoning; the rest is what the linked source states. Pages were read through a summarising fetcher or search extracts, so check exact figures at the URL before relying on them. Nothing was installed or run.

**Budget (inference).** If 1.5-2 s is one page's time per action, 11-25 minutes on four pages means about 1,300-4,000 actions for 250-320 controls; if it is wall-clock per action, about 330-1,000. Either way, one minute needs both far fewer actions and cheaper ones. No single item below delivers that alone.

| Idea | Expected gain and evidence | Maturity | Limits | Fit |
|---|---|---|---|---|
| Act once per class of equivalent controls | Better models with far fewer duplicates ([FragGen](https://arxiv.org/html/2110.14043)); no speed figure | Research code | Wrong merges hide flows | High |
| Map from source, browser only confirms | 94.6% precision, 88.8% recall of route edges, Vue ([paper](https://arxiv.org/html/2606.27665)) | Research | Roles, data, portals | High |
| Re-explore only what a change touches | Vendor: thousands of flows in 2-4 min, sessions picked by executed lines ([Meticulous](https://www.meticulous.ai/blog/technology-deep-dive)) | Commercial | Needs a per-flow coverage index | High |
| Build-time source tags | Enables the two rows above; no speed figure | Mature plugins | Dev build; third-party components | High |
| Virtual time | 3.04 s to 0.03 s on one 3 s timer, in Lightpanda ([PR](https://github.com/lightpanda-io/browser/pull/3450)) | Chrome: experimental, headless shell only | No gain while fetching | Medium |
| In-memory network replay | No speed figure found | Mature | Writes are not simulated | Medium |
| Production build instead of Vite dev | No figure; Vite says unbundled dev can load slowly ([Vite](https://vite.dev/guide/why)) | Mature | Loses dev-only debug data | Medium (measure first) |
| Snapshot or fork the browser | 50-130 ms warm clone ([smolvm](https://github.com/smol-machines/smolvm/tree/main/examples/headless-browser), self-reported) | Early | Linux/macOS | Low on Windows |
| Alternative engines | Up to 9x, vendor-measured ([Lightpanda](https://github.com/lightpanda-io/browser)) | Young | Layout fidelity | Low |
| WebMCP | No crawl speed-up | Origin trial | App must declare tools | Low |

## 1. Virtual time and determinism

- **CDP `Emulation.setVirtualTimePolicy`**: still marked experimental. Policies are `advance`, `pause` and `pauseIfNetworkFetchesPending`; the last does not advance while any fetch is pending ([protocol source](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/Emulation.pdl)).
- A Chromium engineer (November 2024) wrote that virtual time and manual frame control are **not supported in new headless**, remain in `chrome-headless-shell`, were never available headful, and are not an officially supported API ([thread](https://groups.google.com/a/chromium.org/g/headless-dev/c/WgNE0CAlx-8)).
- Known problems are mostly in third-party reports: a budget that never expires ([issue](https://github.com/Szpadel/chrome-headless-render-pdf/issues/29), Chrome 65, old). I found no current Chromium bug list.
- **`HeadlessExperimental.beginFrame`** needs a target created with BeginFrameControl ([protocol](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/HeadlessExperimental.pdl)); same headless-shell restriction.
- **Playwright `page.clock`** fakes `Date`, timers, `requestAnimationFrame`, idle callbacks and `performance` ([docs](https://playwright.dev/docs/clock)). The docs say nothing about CSS animations or network. **Inference:** it can fast-forward debounce and toasts, not compositor animations or server latency.
- Related waits: Playwright's `click` requires an unchanged bounding box for two animation frames ([docs](https://playwright.dev/docs/actionability)). `reducedMotion` only helps if the app's CSS honours it ([docs](https://playwright.dev/docs/emulation)); CDP can change [animation playback rate](https://playwright.dev/docs/api/class-cdpsession).

**Fit (inference):** first measure how much of each action is timers versus network versus boot. Virtual time only removes the first.

## 2. Restoring state without replaying

- **bfcache** restores only browser back/forward navigations, not SPA soft navigations ([web.dev](https://web.dev/articles/bfcache)). Playwright also launches Chromium with `--disable-back-forward-cache` ([source](https://raw.githubusercontent.com/microsoft/playwright/main/packages/playwright-core/src/server/chromium/chromiumSwitches.ts)). Not a way to jump to an arbitrary state.
- **`storageState`** restores cookies, localStorage and optionally IndexedDB, not sessionStorage or in-memory state ([docs](https://playwright.dev/docs/auth)). Good for skipping login only.
- **CRIU** cannot checkpoint apps attached to a real X server or most devices ([CRIU](https://criu.org/What_cannot_be_checkpointed)). It is a Linux tool; I found no native Windows support and no working headless Chrome recipe.
- **Firecracker** snapshots need a KVM host; network state may not survive, and resuming one snapshot twice duplicates random values and tokens ([docs](https://github.com/firecracker-microvm/firecracker/blob/main/docs/snapshotting/snapshot-support.md)).
- **smolvm** clones a warm headless Chromium VM in 50-130 ms on an M4 Max; needs `--no-zygote`, resets connections, lists no Windows host ([README](https://github.com/smol-machines/smolvm/tree/main/examples/headless-browser)).
- **TClone** forks live GUI containers with a modified Linux kernel and extended CRIU; not released ([paper](https://arxiv.org/html/2605.17320)).
- **Forking only a renderer:** I found no API or project.
- **Framework state:** Redux undo restores only the wrapped store slice, not component state or server writes ([docs](https://redux.js.org/usage/implementing-undo-history)). I found no tool that restores a whole React app (fibers, query cache, DOM, focus).

**Inference:** the cheap substitute is to stop restoring: reuse a live page, open routes by direct URL, undo with Escape/close, and reload only when a check shows the state drifted.

## 3. Faster engines

| Engine | Layout/visibility | Numbers (who) | Windows |
|---|---|---|---|
| [chrome-headless-shell](https://developer.chrome.com/blog/chrome-headless-shell) | Chrome content layer | "more performant" in some ways; no figure (Google) | Yes |
| [Lightpanda](https://github.com/lightpanda-io/browser) | Partial | 100 pages 5 s vs 46 s, 123 MB vs 2 GB (vendor) | WSL2 only |
| [Obscura](https://github.com/h4ckf0r0day/obscura) | Own block/flex/grid renderer, "still evolving" | 51-84 ms vs 500-800 ms page load ([author](https://github.com/h4ckf0r0day/obscura-benchmark)) | x86_64 |
| [Servo](https://servo.org/blog/) 0.9.0 (2026-12-11) | Real engine | No comparison found | [Listed](https://servo.org/) |
| [jsdom](https://github.com/jsdom/jsdom) | **None**; no navigation | None | Yes |
| [happy-dom](https://github.com/capricorn86/happy-dom) | README does not say | None on the page | Yes |
| [Vitest browser mode](https://vitest.dev/guide/browser/) (5.1.2) | Real browser | No figures | Yes |

- Lightpanda has reported layout faults: [5x5 px form controls](https://github.com/lightpanda-io/browser/issues/4965), [ignored flex-grow](https://github.com/lightpanda-io/browser/issues/4964), [wrong hit testing in scroll containers](https://github.com/lightpanda-io/browser/issues/4171). Status of each not checked.
- jsdom lacks [ResizeObserver](https://github.com/jsdom/jsdom/issues/3368) and [pointer capture](https://github.com/testing-library/user-event/discussions/1087), which Radix components use.
- Vitest browser mode runs components in a real browser; it is not a faster engine.
- I found no independent benchmark, and none showing Radix, Ant Design or MUI apps working correctly on Lightpanda, Obscura or Servo.

**Fit:** low as a replacement. **Inference:** headless shell is worth an A/B test.

## 4. Network record and replay

- **Playwright HAR** matches URL and method strictly, plus the exact POST body ([docs](https://playwright.dev/docs/mock)). Unmatched requests are aborted by default; Service Worker requests are not served ([API](https://playwright.dev/docs/api/class-browsercontext#browser-context-route-from-har)). Form values the crawler invents will not match.
- **Enabling routing disables the HTTP cache** ([docs](https://playwright.dev/docs/api/class-page#page-route)). **Inference:** with per-action contexts and Vite dev, routing may cost more than it saves; contexts are cheap to create ([docs](https://playwright.dev/docs/browser-contexts)) but app boot in them may not be.
- **MSW** intercepts in browser and Node with handlers you write ([docs](https://mswjs.io/docs/)). Writes need a hand-built stateful fake.
- **Meticulous** answers from the recording: GETs in sequence order, and across sessions by a fingerprint of method, path and JSON body keys (not values) ([docs](https://app.meticulous.ai/docs/concepts/network-recording-and-patching)). No statement found on what an unrecorded POST returns. This is a better matching rule than HAR's for invented form values.
- **Replay.io** records for debugging and QA on its own Chromium 108-based browser ([docs](https://docs.replay.io/reference/replay-runtimes/replay-chrome)). It is not network mocking; current Windows support unconfirmed.

## 5. Crawlers and explorers

- A 2026 [empirical study](https://arxiv.org/html/2606.16650v1), 30-minute budgets and a fixed 1 s between actions: average code coverage Crawljax 49%, FragGen 50%, WebExplor 52%, WebRLED 58%, an LLM explorer 49% (under 300 actions per run). Changing Crawljax's state abstraction moved coverage from 39% to 54%. It reports no actions per minute for the non-LLM tools.
- **FragGen:** fragment-level state equivalence; deprioritises actions equivalent to explored ones; F1 0.80 against 0.47; ends on its own on 4 of 8 apps ([paper](https://arxiv.org/html/2110.14043), 60-minute crawls).
- **WebEmbed** reports near-duplicate F1 0.96 against FragGen's 0.76 ([paper](https://arxiv.org/pdf/2306.07400)).
- **Gelato** notes replay from the root is costly and searches for the shortest path from the current state instead ([paper](https://arxiv.org/pdf/2004.06292)).
- **LLMVue:** static model guidance gave 1.73 vs 1.04 and 3.37 vs 2.02 actions per second against random, two apps ([paper](https://arxiv.org/html/2606.27665)).
- **Bombadil** (Antithesis, v0.9.0): property-based random exploration ([repo](https://github.com/antithesishq/bombadil), [manual](https://antithesishq.github.io/bombadil/)). It hunts bugs rather than maps; no throughput figure found.
- **QA Wolf** mapping agent: model thinking was 96% of session time; decoupling exploration from writing took one benchmark from about 80 to 156 flows in 15 minutes ([blog](https://www.qawolf.com/blog/teaching-an-agent-to-think-like-a-tester-how-we-built-mapping-ai)). Docs quote 30 minutes to several hours for a full app ([docs](https://docs.qawolf.com/product-mapping)).
- **Playwright planner agent** explores and writes a test plan; no timing published ([docs](https://playwright.dev/docs/test-agents)).

**Inference:** LLM explorers are too slow for this target. The useful idea is equivalence: 50 row menus from one component are one action.

## 6. The map from source

- **Vue** ([paper](https://arxiv.org/html/2606.27665)): AST pass over router, `router-link`, menus and router calls, then an LLM pass for selectors and visibility conditions, then filtering. Across ten projects: precision 94.6%, recall 88.8%, F1 91.3%. Edges are between routes, not every control. Extraction time not reported.
- **Android:** [GATOR](https://haowei-wu.github.io/ase15.pdf) builds window transition graphs statically. Search extracts of [ProMal](https://xusheng-xiao.github.io/papers/promal_icse_cr.pdf) (ICSE 2022) give GATOR precision 46% / recall 60% and ProMal (static + dynamic + ML) 90% / 80%. **Unverified:** I could not read the tables.
- A later [study of seven tools](https://dl.acm.org/doi/10.1145/3776553) says all report wrong transitions and miss some; its figures were inaccessible. I got no Backstage figures.
- **React:** React Router framework mode declares routes as data ([docs](https://reactrouter.com/api/framework-conventions/routes.ts)). I found no evaluated static extractor of a React UI/navigation graph.

**Fit:** high. **Inference:** emit the map from source in seconds, mark each item "static, unconfirmed", then confirm in the browser in priority order. This meets "a first map in a minute" even if confirmation takes longer.

## 7. Tagging controls at build time

- **code-inspector-plugin** adds source information through Vite, webpack, Rspack, esbuild, Turbopack and others; React, Vue, Svelte, Solid and more ([docs](https://inspector.fe-dev.cn/en/guide/start.html), [repo](https://github.com/zh-lx/code-inspector)). No cost figure.
- **LocatorJS** offers a Babel plugin that records component locations ([docs](https://www.locatorjs.com/install/react-data-id)).
- **React 19** removed `_debugSource` with no one-to-one replacement ([issue](https://github.com/facebook/react/issues/31981)). DEV builds now capture an Error stack per element (`_debugStack`), with a **cap on how many elements get a real stack**, 10 frames each, none in production ([source](https://raw.githubusercontent.com/facebook/react/main/packages/react/src/jsx/ReactJSXElement.js)). Positions refer to transformed code and need source maps ([project PR](https://github.com/Hugelidus/Pointcast/pull/41)).
- Not researched to primary source: react-dev-inspector, Lovable/Bolt/v0 attributes, Vue and Svelte equivalents beyond the plugin above.

**Inference:** inject your own Vite plugin from the tool (wrapping the user's config) that stamps `file:line:component` on host elements. It will not tag elements rendered inside prebuilt libraries (Radix, MUI internals); attribute those to the nearest tagged ancestor or owner. One [`DOMSnapshot.captureSnapshot`](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/DOMSnapshot.pdl) call then returns every node with layout, so enumeration needs no per-element round trips.

## 8. The map from use, and incremental crawling

- **rrweb** records a DOM snapshot, mutations and interactions ([repo](https://github.com/rrweb-io/rrweb)); it maps only what someone did.
- **Meticulous** indexes which JS and CSS lines each session executes, selects the subset affected by a change, and fills gaps with agents ([blog](https://www.meticulous.ai/blog/technology-deep-dive)).
- Playwright's `--only-changed` selects changed **test files** from Git, not tests affected by app changes ([docs](https://playwright.dev/docs/test-cli)). Per-test V8 coverage is Chromium-only and needs your own mapping ([example](https://github.com/bgotink/playwright-coverage)).

**Fit:** high for "seconds after a change". **Inference:** store, per explored edge, the source files or functions it executed; on change, re-run only intersecting edges. Changes to shared providers, CSS or API schemas will invalidate most of the map. Existing e2e runs make a free seed.

## 9. Apps that declare their actions

- **WebMCP**: W3C Community Group draft dated 2026-12-24, not a standard or on the standards track ([spec](https://webmachinelearning.github.io/webmcp/)). Chrome origin trial from 149, imperative and form-based declarative APIs; Chrome says it may work headless but is designed for human-involved browser use ([Chrome](https://developer.chrome.com/docs/ai/webmcp)).
- Third-party sources disagree on the trial's end and the API's entry point ([example](https://richdevtools.com/articles/web/webmcp-origin-trial)). I found no shipping signal from Firefox or Safari.

**Fit:** low. It lists what an app chooses to expose, not every control, and requires app changes.

## Open questions for experiments

1. Per action, what share is context creation, app boot, replayed steps, stability wait and form values? Everything else depends on this.
2. How much does a production build (or warm, shared cache) cut boot time against Vite dev?
3. How many of the controls collapse into equivalence classes by source location plus role, and how many flows does that lose?
4. Reusing a live page with URL/Escape reset: how often is state wrong, and can a cheap DOM hash detect it?
5. What precision and recall does the existing static scan reach against the explored map as ground truth, per role?
6. Does fast-forwarding `page.clock` break this app's debounce, TanStack Query or toast logic?
7. Is `chrome-headless-shell` measurably faster than new headless on this workload?
8. Beyond four pages, where does throughput stop scaling: CPU, dev server or backend?
9. How many form values per field actually reveal new controls? Can validation schemas read from source replace trial values?
10. Can a fake backend keyed on method, path and body shape keep flows working through writes?
