# uiatlas

A map of every control and user flow of a web app, written as JSON, so that an on-screen guide,
a chat assistant and a validator can all work from the same source.

**Status: phase 2.** The map format, two demo apps with a hand-made list of their controls, and a
command line tool that maps a web app: it reads the source, explores the running app and says what is
missing. It uses no AI. There is no guide, chat, `init`, `find` or `validate` yet.

## Layout

- `packages/core`: the `uiatlas` package: the format (`parseFlow`, `parseScreen`, `checkMap`,
  `jsonSchemas`), `scan`, `explore`, `report` and the command line.
- `demos`: the same small app built twice, its hand-made map and the browser tests.

## Commands

Requires Node 22.18 or later (the command line runs from TypeScript source) and pnpm. The browser
tests and `explore` use an installed Chrome or Edge.

```sh
pnpm install
pnpm test          # unit and browser tests
pnpm typecheck
pnpm demo:react    # http://localhost:5301
pnpm demo:html     # http://localhost:5302
pnpm --filter @uiatlas/demo-react build
pnpm --filter @uiatlas/demo-html build
```

## Mapping an app

```sh
node packages/core/src/cli.ts scan    --dir demos/react/uiatlas   # reads the source, writes scan.json
node packages/core/src/cli.ts explore --dir demos/react/uiatlas   # explores the running app, writes explore.json
node packages/core/src/cli.ts report  --dir demos/react/uiatlas   # writes screens/*.json and coverage.json
```

`--dir` is the folder that holds `config.json` (default `./uiatlas`). Start the app before `explore`
(for the demo above, `pnpm demo:react`). The exit code is 0 when the command ran and 1 with a message
when it could not. `screens/` is generated: `report` overwrites it and removes screens that are gone.

### config.json

```json
{
  "version": "1",
  "baseUrl": "http://localhost:5301",
  "allow": ["http://localhost:5301"],
  "source": ["../src", "../index.html"],
  "routes": ["/users"],
  "roles": { "admin": { "query": { "role": "admin" } }, "viewer": { "storageState": "viewer.json" } },
  "writes": "block",
  "reset": { "method": "POST", "path": "/api/__reset" },
  "components": { "MyButton": "button" },
  "limits": { "actions": 400, "depth": 6, "seconds": 120 },
  "browser": "chrome"
}
```

| Key | Meaning |
| --- | --- |
| `baseUrl`, `allow` | The app, and the only origins the browser may reach. Both required. |
| `source` | Folders or files to read, relative to `--dir`. Without it, coverage cannot be calculated. |
| `routes` | Where to start (default `["/"]`). Other routes are found through links. |
| `roles` | One isolated exploration each, signed in with query parameters or a saved browser state. |
| `writes` | `block` (default) or `allow`. |
| `reset` | Request that restores the app's data, sent before each replayed path. |
| `components` | Extra component or helper names that stand for a control. |
| `limits` | Actions per role, steps per path, and seconds for the whole exploration. |
| `browser` | `chrome`, `msedge` or `chromium`. By default the first that starts, in that order. |

### Safety rules of `explore`

- It does not start unless the origin of `baseUrl` is in `allow`.
- Every HTTP request and WebSocket to another origin is aborted, redirects included, and the browser
  cannot look up hosts that are not allowed.
- With `writes: "block"`, every request other than GET, HEAD and OPTIONS is aborted, and nothing is
  sent through WebSockets. A GET that changes data in your app is not detected, so point it at a test
  environment.
- Service workers are blocked, event streams aborted, WebRTC removed, native dialogs dismissed,
  popups closed and downloads refused. Blocked requests are counted in `explore.json`.
- The data typed into forms is invented. Text on a page is only ever read as data.

### What the report says

A control without a fixed name, such as a checkbox repeated in every row, carries a `locator` instead.

Every control in the code is `confirmed`, `unreached` (with a file, line and reason) or `uncertain`;
every control seen in the browser is `confirmed`, `observed` or `uncertain`. The two sides each add
up to their total. The percentage is the share of controls in the code that were confirmed; it is not
given when there is no source or some of it cannot be read.

### Limits

- Names computed at run time are followed only through constant lists. Messages held in variables stay `uncertain`.
- `conditions` are those written around a control or around the place its element is added; a condition
  on the component that contains it is not carried along.
- Controls that only appear on hover, drag or keyboard shortcuts, and content inside frames or canvas, are not explored.
- A role given in the query is not re-added when the app reloads a page without it.
- When `writes` is `allow` and `reset` is set, roles share the app's data and take turns.

## The format

A map is made of `screens/<id>.json` files (the controls of each screen) and `flows/<id>.json` files
(the steps of a task). `parseScreen` and `parseFlow` report every problem with its file, line and column;
`checkMap` checks that the files agree with each other.
