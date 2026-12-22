# Demo apps

A small user management app with invented data, built twice: with React and with plain HTML and JavaScript.

```sh
pnpm demo:react    # http://localhost:5301
pnpm demo:html     # http://localhost:5302
```

Add `?role=viewer` to the address to use the app as a viewer. The default role is `admin`.
Data is kept in memory and starts over when the server restarts.
