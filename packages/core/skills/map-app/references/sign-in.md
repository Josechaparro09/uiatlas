# Apps with a login

A role can start from a saved browser session, so uiatlas never sees a password.

1. Use test accounts only, one per role, from the project's seed data or from the person. Never use
   someone's real account.
2. Save a session for each role as `<dir>/<role>.state.json`. The `.gitignore` written by `init`
   leaves these files out of the repository, because a session works like a password.
3. Point each role at its file, relative to `config.json`:

```json
"roles": {
  "manager": { "storageState": "manager.state.json" },
  "viewer": { "storageState": "viewer.state.json" }
}
```

To save a session, sign in with a short Playwright script kept outside the repository:

```js
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext();
const page = await context.newPage();
await page.goto('http://localhost:3000/login');
await page.getByLabel('Email').fill(process.env.TEST_EMAIL);
await page.getByLabel('Password').fill(process.env.TEST_PASSWORD);
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL((url) => !url.pathname.startsWith('/login'));
// What the app keeps only for the tab, which Playwright leaves out of the saved state.
const tab = await page.evaluate(() => ({
  origin: location.origin,
  localStorage: Object.entries(localStorage).map(([name, value]) => ({ name, value })),
  sessionStorage: Object.entries(sessionStorage).map(([name, value]) => ({ name, value })),
}));
const { cookies } = await context.storageState();
await writeFile('uiatlas/manager.state.json', JSON.stringify({ cookies, origins: [tab] }));
await browser.close();
```

If the login uses a code, a captcha or another provider, ask the person to sign in themselves in a
visible window (`headless: false`) and save the session after that.

To map the login page as well, add a role with no session, such as `"visitor": {}`, and its route.

When every screen turns into the login page, the session expired or logging out ended it. Save it
again. If it keeps happening, check whether the app ends the session on the server when a way
presses "Log out"; the other ways then run signed out.
