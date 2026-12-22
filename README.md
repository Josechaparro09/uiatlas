# uiatlas

A map of every control and user flow of a web app, written as JSON, so that an on-screen guide,
a chat assistant and a validator can all work from the same source.

**Status: phase 1.** This phase contains the map format with its validation, and two demo apps with a
hand-made list of their controls. There is no scanner, explorer, report, command line tool, guide or chat yet.

## Layout

- `packages/core`: the `uiatlas` package (`parseFlow`, `parseScreen`, `checkMap`, `jsonSchemas`).
- `demos`: the same small app built twice, its hand-made map and the browser tests.

## Commands

Requires Node 22.12 or later and pnpm. The browser tests use an installed Chrome or Edge.

```sh
pnpm install
pnpm test          # unit and browser tests
pnpm typecheck
pnpm demo:react    # http://localhost:5301
pnpm demo:html     # http://localhost:5302
pnpm --filter @uiatlas/demo-react build
pnpm --filter @uiatlas/demo-html build
```

## The format

A map is made of `screens/<id>.json` files (the controls of each screen) and `flows/<id>.json` files
(the steps of a task). `parseScreen` and `parseFlow` report every problem with its file, line and column;
`checkMap` checks that the files agree with each other.
