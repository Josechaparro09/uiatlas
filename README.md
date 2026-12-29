# uiatlas

A map of every control and user flow of a web app, written as JSON, so that an on-screen guide,
a chat assistant and a validator can all work from the same source.

**Status: phase 3.** The map format, two demo apps with a hand-made list of their controls, and a
command line tool that sets up a project, maps a web app (it reads the source, explores the running
app and says what is missing), looks up flows and controls, and validates flows in a browser. It uses
no AI itself; two skills tell an assistant how to use it. There is no guide or chat yet.

## Layout

- `packages/core`: the `uiatlas` package: the format (`parseFlow`, `parseScreen`, `checkMap`,
  `jsonSchemas`), `scan`, `explore`, `report`, `init`, `find`, `validate` and the command line.
  `skills` holds `map-app` (map or update an app's map) and `write-flow` (create or repair a flow).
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

## Setting up a project

```sh
node <uiatlas>/packages/core/src/cli.ts init --url http://localhost:3000
```

`init` writes `uiatlas/config.json` (only that origin is allowed, writes are blocked, one role
`user`), `uiatlas/.gitignore`, and copies the skills to `.claude/skills` (`--agent agents`:
`.agents/skills`). `--source <path>`, repeatable, says what to read; the default is `./src` and
`./index.html` if they exist. It never overwrites a file: one that differs is kept and named. Then ask
your assistant to "map this app".

## Mapping an app

```sh
node packages/core/src/cli.ts scan    --dir demos/react/uiatlas   # reads the source, writes scan.json
node packages/core/src/cli.ts explore --dir demos/react/uiatlas   # explores the running app, writes explore.json
node packages/core/src/cli.ts report  --dir demos/react/uiatlas   # writes screens/*.json and coverage.json
```

`--dir` is the folder that holds `config.json` (default `./uiatlas`). Start the app before `explore`
(for the demo above, `pnpm demo:react`).
A compiled build served locally maps faster than a development server. While it runs, `explore`
prints every 15 s to stderr how long it has been, the actions done and those left to try. The exit code is 0 when the command ran and 1 with a message
when it could not. `screens/` is generated: `report` overwrites it and removes screens that are gone.

### Looking up and validating

```sh
node packages/core/src/cli.ts find "create a user" --dir demos/react/uiatlas [--role admin] [--json]
node packages/core/src/cli.ts validate [flow-id ...] --dir demos/react/uiatlas [--allow-partial]
```

`find` reads only `flows/` and `screens/`: no network, no AI. It matches words, ignoring case,
accents, plurals and common English and Spanish words, in goals, control names and descriptions, and in
what flows type, choose and expect. It prints at most 5 flows and 10 controls. When nothing has enough
of the words, it prints the best partial matches and says so.

`validate` first checks every screen and flow file (the file name must be the flow id), then runs each
flow in a fresh browser context, as its role, from its `start`, after `reset`, with the safety rules of
`explore`, and requires everything in `expect` to hold. A step that sends a request other than GET, HEAD
or OPTIONS needs `"effect": "write"`, and a step with it must send one. With `writes: "block"` a flow
that writes is aborted at that request and reported as not completed, which fails unless
`--allow-partial` is given. The exit code is 1 on any failure. `validate` never edits a flow.

A step without `row` on a control that is on the page several times uses the first, and passes with a
warning under the flow's line:

```
PASS orders.complete: passed (1 step)
  warning: step 1, control "board.complete": 3 of them are on the page and the first was used; add "row" to say which
```

When an expected text does not appear, the message shows the closest text the page did show, what is
under its heading instead, or what the row or card says. When it is there before the first step inside a
longer line, that line is shown. When several rows or cards contain a `row`, up to four of them are
shown, so that a text that tells them apart can be chosen.

A `visible` with a name or a pattern has to be there with those words. Another message at the same place
fails, and the failure says what is there: `in its place is "Payment kept"`.

A flow with `"status": "draft"` that passes also lists what the task left on its screens and no text of
it checks, and the texts of it that hold and prove little:

```
PASS orders.pay: passed (3 steps, 2 checks)
  as before: "Customer: Ana Ruiz" (at the end in the row of "O-1")
  new and not checked, check 1 (/receipt): "Received: $ 100", "Service restored: Yes"
  weak, check 1 (/receipt): "$ 90" is there 2 times: "Receipt R-20 for $ 90", "Value: $ 90". Write it with the words beside it
  weak, check 2 (/register): "18 Nov 2026" says nothing by itself. Write "Date: 18 Nov 2026"
Total: 1 passed (1 with results not checked), 0 failed, 0 not completed (of 1)
```

`new and not checked` is what was not there before the task, each thing once in the whole flow:

- At the end: the messages and values that were not there right before the step that writes (or, for a
  flow that writes nothing, before the last step that acts). When the flow ends on another screen, also
  the values that the form already showed. When `expect` has a `row`, the new messages come apart, since a
  `row` leaves them out: expect the message there, and look at the row in `checks`.
- In a check: what its screen did not show before the task, or its row when it has a `row`.

`as before` is what the row in the flow's own `expect` said before the task as well. What has to stay so
belongs in `still`.

A value is given with its heading when it has one: its column, the term of a description list, or the
label beside or under it. A heading or a button alone is left out, and so is what the flow or another
check on the same screen covers. At most 12 texts are given for each place.

`weak` is a text that would hold without what it is there to prove: it is in several places of the page,
or it is only a figure, a date or one short word that the page shows under a heading. Write it as
`Heading: value`, which holds only when that is the whole value under that heading.

This is advice: it changes neither the result nor the exit code, and some of those texts need no check.
`Total` says how many of the flows that passed have any.

When such a flow has a step with `"effect": "write"`, `writes` is `"allow"` and there is a `reset`,
`validate` also looks at the other screens before and after it, and says what differs and no check covers:

```
  changed and not checked, every screen: "Open orders: 1" (was "Open orders: 2")
  changed and not checked, /orders in the row of "O-1": "Owes: $ 0" (was "$ 90")
  changed and not checked, /queue: the row "Ana Ruiz" is gone
  changed and not checked, /orders/O-1, tab "Payments": new row "PG-906": "$ 90"
  changed and not checked, /payments/PG-906: a new page, of the row "PG-906"
  looked at 8 places before and after (3 s)
```

It looks at every screen of the map that the role has and whose address has no parameter, at the records
the flow is about (those whose link, or its row, says a `row`, `text`, `still` or `gone` of the flow, and
those it goes through), and at each of their tabs (`role="tab"`). Nothing else is clicked. It looks at 60
places at most, and gives up to 12 of them with 8 texts each. What only tells the time is left out, and
so are rows that a list cut into pages lets go of, and what a closed part of the page holds. What
several addresses of one screen share is told once. Flows of one role share the look before them. When
nothing is left it says `every change found on N places is checked`; when it cannot look it says why,
and the flow still passes. The result of each flow has the same in `changed` and `looked`.

The roles of a control may be incomplete when a limit cut `explore`: `report` then marks it
`"rolesIncomplete": true`, and `validate` warns instead of refusing a flow of another role. The browser
decides.

### Walking a map written from the source

```sh
node packages/core/src/cli.ts walk [screen-id ...] --dir demos/react/uiatlas [--all]
```

For a map that an assistant wrote by reading the code (`"origin": "inferred"`), `walk` checks the files,
takes the `reach` of every control for every role it lists, and looks for each control in the state
its way leads to. Each way is walked once; shorter ones are read in passing. The button or link of a
message counts as shown even if the message is gone before the page is quiet. A message is what a
`status`, an `alert`, an `output` or a region with `aria-live` that can be seen says; each item of a list
in such a region is one. It is told by all it says or by one part, such as its title, and by a `pattern`
too, also when it lies behind an open dialog. An `other` that is only text on the
page, such as the title of a dialog or a paragraph, is no control: it is not confirmed, and `walk` says
so, since a flow can check such a text without it being in the map. A control is confirmed,
not shown, or its way failed at a step. It prints the failures grouped by cause, what is on screen
and not in the map, also of what an earlier run confirmed, and what the source has and the map does not, without what `notes.json` explains
under `unreached`; `walk.json` holds all of it. What takes clicks but does not look like a control (no
role, and the pointer does not change over it), as the headings and tags of some component libraries, is
only counted there and has `"listens": true` in `walk.json`. Source files that `scan` cannot read, such
as `.vue` and `.svelte`, are listed as not compared. It sets
`"origin": "confirmed"` where every role listed was shown the control, adds the `locator` it found to a
control told by a pattern or by nothing (a message told by its pattern needs none), and changes nothing else. The safety rules of `explore` apply.
The exit code is 1 when anything is not confirmed.

A control has one way, for all its roles. When `walk` shows it to a role that it does not list, add the
role if the way works for it too; when its way fits only some of its roles, list it once more under
another id, with the other roles and their way.

A later run walks only what is not confirmed or has changed; `--all` walks everything. What was confirmed
is kept in `walk.json`, so screen files that are written again without their marks get them back.
"Changed" is told from the map alone: the name, pattern, aliases, kind, guide, roles, way, and the
controls the way uses. A change in the app is not seen.

A compiled build of the app is walked faster than its development server, with the same result. The app
must answer within 30 seconds; the message says whether it took longer or could not be reached.

In a way or a flow, `fill` with a date picks that day in the calendar a field opens, and fails when the
calendar does not let it be picked. Write such a date as `YYYY-MM-DD`. A control that lies under another
one fails with the name of what covers it.

A name that holds data is written as `"name": null` and a `pattern`, with each part that is data in
braces: `"pattern": "Actions for {customer}"`. A pattern with words of its own stands for every control
it matches. One that is only a brace (`"{customer}"`) does not stand for what another control of the
map is called, is not confirmed by a message, and must leave one group of repeated controls, or it is
ambiguous. In what `walk` lists as not in the map, it stands for the names it was found with and for
what is at the same place on the same screen; and a control found in a dialog stands for the same one
when the same control opened that dialog, whatever record names it. A control with
neither `name` nor `pattern` has no accessible name, and must be the only one of its kind there.

### notes.json

Optional, next to `config.json`; `report` applies it, so hand-made knowledge survives a new run.

```json
{
  "version": "1",
  "controls": { "reports.unnamed-1": { "id": "reports.help", "description": "Opens the help panel" } },
  "unreached": [{ "file": "src/x.tsx", "kind": "button", "name": "Export", "reason": "Only on the paid plan" }]
}
```

`controls` renames ids everywhere and adds a description. `unreached` explains a control that was not
reached; `coverage.json` keeps both the evidence `reason` and your `note`. For a computed name use
`"name": null` with `nameExpression`. An entry that matches nothing, or a rename that collides, is
listed under "Problems".

### data-guide

An element with `data-guide="users.new"` (a valid id) gets that id, whatever its text, and the screen
records `"guide": true`. It is then located by the attribute, before its kind and name, and before
`locator`. Rows that repeat one control may share a value; two different controls on a screen may not:
`explore` warns and `validate` reports them as ambiguous. The same value on several screens is one
control, listed on the first screen that showed it. Such an id is not renamed by `notes.json`.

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
  "values": { "Access code": "1234", "/members/new": { "Access code": "9999" } },
  "limits": { "actions": 800, "depth": 6, "seconds": 1800, "forceTries": 0, "forceSeconds": 60 },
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
| `reset` | Request that restores the app's data, sent at the start and again after something was written. |
| `values` | What to type or choose in a field, by its label, control id or `data-guide`; wins over invented values. `"true"` or `"false"` for a checkbox. An object under a path holds the values of that screen alone, which come before the others: `"/children/new": { "Date of birth": "2019-03-04" }`. In the path, `:id` or the like stands for any one part. A group of radios or toggle buttons takes, under what the group is called, the name of the one to choose. |
| `components` | Extra component or helper names that stand for a control. |
| `limits` | Actions per role, moves per path (completing a form is one), and seconds for the whole exploration (1800 by default; an app with a dozen screens and three roles needs 10 to 15 minutes). Near a limit, new screens and records are tried before forms sent once more. `forceTries` and `forceSeconds` bound, per role, the forcing of states, which is off unless `forceTries` is above 0. |
| `browser` | `chrome`, `msedge` or `chromium`. By default the first that starts, in that order. |
| `engine` | How `explore` moves: `replay` (default) starts every path in a fresh page; `live` goes on from pages it keeps open. `live` is an experiment that has not been measured on enough apps, so do not rely on it. |

### How it explores

- A checkbox or radio that is see-through, with its drawing or label on top, is clicked on what is
  drawn there, in `explore` and `validate`.
- A first load that times out is asked for once more.
- Each path is replayed in a fresh browser context, up to four at a time. A page is read once it has
  stopped changing: nothing loading, no short timer pending, and the address matching what is shown.
- With `writes: "allow"` and no `reset`, the run changes the data it explores; `explore` warns first.
- With `writes: "allow"` and a `reset`, replays run side by side until one is about to write. That
  request waits until no other replay is looking, and the data is reset before the next one does.
  Without a `reset`, the replay that writes runs alone all the same; it just has nothing to put back.
- When a limit stops the run, `explore` and `report` say so first and name the limit to raise;
  controls may be missing and the roles of a control incomplete (`rolesIncomplete` in
  `coverage.json`).

### Forms

- A button that sends fields still empty gets them filled and is pressed as one move: each empty,
  enabled field gets an invented value (a date a week ahead, within `min` and `max`, the first choice
  of a list), including fields that appear on the way. Boxes that are not required are ticked only
  while the button stays disabled. A button that stays disabled is not pressed.
- A form with no button of its own that sends it, such as a wizard step with Back and Next in a
  footer beside it, is sent by the buttons that follow it in the nearest box that has any, or else by
  those before it, or by those of a fixed or sticky bar outside the main content. Where none of them
  says that it sends, each of the last three is tried. The `form` attribute says which form a field or
  button belongs to. Search and filter forms take no buttons from outside, and nothing is taken from a
  header, navigation, sidebar, toolbar or a box with a table or many links.
- Buttons that say Cancel, Back, Close, Reset and the like are never what sends a form, and one left
  out of the tab order only when it is disabled and says that it sends; those that say
  Next, Continue, Save, Submit and the like always may be, wherever they are among the others.
- Outside a form that is completed, the first real choice of a list of more than eight is tried.
- A button that is still there on a step with nothing left to fill, such as a review, is pressed
  once more. A button that opens a list of choices counts as a field.
- A date is picked as a day of the calendar that opens when the field is read-only, is a labelled
  button that opens a popup (a field that shows its value), or is a combobox that shows a calendar
  instead of a list. A text field whose placeholder says how a date is written, such as `mm/dd/yyyy`,
  is given one written that way, and its digits are typed key by key when the field only hears keys.
  A field that does not keep what was written and opens a calendar is given a day clicked in it.
- A calendar whose month has no day to pick is turned on to one that has, and a date that was not
  taken is tried a week later, then months later. Where the days say their date (`aria-label`,
  `title`, `data-date`), the wanted date is turned to and picked, up to 14 months away. A day that
  looks off (a not-allowed cursor, no pointer events) counts as off.
- A figure that only two buttons change, shown between them, is raised once after a refusal: to the
  least figure written by it that is above what it shows, or by one.
- A replayed step waits, up to 3 seconds, for a control that the page draws late.
- A field with a `datalist` is given one of its suggestions.
- A box that counts (`role="spinbutton"` or a numeric `inputmode`) is given a number, within its
  `aria-valuemin` and `aria-valuemax` too.
- A text or date field is also clicked once, so that what it opens, such as a calendar, is listed.
- This happens again for each new set of fields, such as the next step of a wizard or what a ticked
  box or another choice reveals. `reach` records the real steps.
- Autocompletes are opened, typed into if they offer nothing, and one of their options is picked;
  a `select` step does the same in `validate`, waits for a list that a server answers, and when it does
  not find the choice says which ones it saw.
- Controls built by component libraries are used the way a person uses them: a radio or switch
  drawn over a hidden input is its label, a native range input hidden in a drawn thumb is listed
  through the thumb (and a slider takes no name from the value it shows), a list drawn beside the one
  for screen readers is that list,
  and a date written part by part is one field typed part by part. What is faded out inside its
  container, ignores the pointer or is for screen readers only is not listed.
- A small popup marked as a tooltip that has buttons is named by what it asks, so the "No" of one
  confirmation is not the "No" of another.
- What holds an open list and the choices drawn for it is not a control of its own, and neither is
  an element whose only handler does nothing.
- A field marked as required is named without the mark ("Email", not "* Email"). The name a browser
  gives, with the mark, is kept in `aliases`, which `find` and `validate` use as well.
- A header or sidebar button that shows each role's own name, such as the user menu, is one control.
- A dropdown marked up as a list that has no name and shows no choice is a menu: what is in it are
  actions. A menu drawn inside a table row is kept apart from the buttons of the row.
- The buttons that turn a calendar's pages ("Previous month, November 2026") and the days of its
  grid are the same controls on every month.
- A widget drawn around a hidden or transparent field, such as a dropdown or a switch, is one control,
  named by the field and operated through a part that can be clicked. Its trigger, label, drawn
  boxes and popup list are not listed separately; a search box in the popup is.
- The box inside a dropdown that shows its value, and an empty one laid over a control, are parts of it. A
  small button in the dropdown, such as the one that clears it, is a control.
- A list or calendar button that shows what was chosen beside an empty box is not chosen again.
- A popup that a field leaves open, such as a calendar or a list, is closed before what lies under it
  is used, in `explore` and `validate`: by a click elsewhere in the same form or dialog, or else with
  Escape. In a form, it is closed as soon as the field has its value. A value that closing clears is
  written again; a form or dialog that Escape closed with it is reported as a failure.
- While a layer covers the whole page, such as the mask of a dialog, what lies under it is neither
  listed nor tried.
- Fields with no button that submits them, common in dialogs, are sent by the last button or by the
  one that waits for them.
- Fields that are in no form and no dialog, as in many apps built from components, belong together
  with the nearest box that holds them all and a button around them. Fields of a header, navigation,
  sidebar or table, search boxes, and boxes that also hold a table or more than three links (lists with
  filters) are left alone.

Each field has a ladder of values, tried best first:

1. what `values` gives it;
2. what the source checks of it: regular expressions (a value is made from the expression and checked
   against it), comparisons, lengths, schema calls (`min`, `max`, `length`, `regex`, `email` and the
   like) and the messages written beside them. A check is tied to a field by the name its value goes
   by, or by its message once shown;
3. what the field and its messages say: lengths in digits, letters or words and ranges of values, ages,
   windows of dates (past, future, days ahead, before or after another field), times, a format shown as
   an example, what it must start or end with, multiples, decimals, figures such as a balance, and a
   field it must match (the later field takes the earlier one's value), and parts that must add up to
   a figure (one takes it all), in Spanish or English;
4. what fields of its kind usually take, and then a varied list.

What a refusal says of a value is kept for that field: a multiple, a least total, a start. Later
values are made to meet it. Text that turns red counts as a complaint, also before anything is sent.

The rules read are those of the files that show the most of what is on the screen, with what they
import (all of them, where no file shows any of it), so that two forms that name a field alike do not
mix. Checks written in markup (`<Item name="code" rules={…}>`) count like those in code. A field is tied to
the name its value goes by through its label, also a native `<label htmlFor>`, and also where a
function of the module makes the field from a key and a label (`box('total', 'Total')`).

A choice made with buttons (two or more alone in a row, saying which is pressed with `aria-pressed`,
or plain buttons under a caption) is a field: one is chosen before the form is sent.

A list of conditions joined by `&&`, such as what a disabled button waits for, is read condition by
condition.

Where a check is code that can be run (a validation function, the condition of an `if` that reports an
error, a schema `refine` or `superRefine`), it is run on the values to be tried, with the constants and
functions it uses from its own module and the local ones it imports, so that a check digit, a sum or
a date worked out from another field is found instead of guessed. A validation map that hands a
value to such a function (`phone: check(v.phone)`) and a box's `setCustomValidity(check(value))` count
too. Where no value of the ladder passes, more are made: what a constant the check looks the value up
in lists, expressions it builds as it runs, figures that follow from others of the form (sums, and
shares by the numbers written in the check), and days written as the box writes them. A value that a check weighs against
a choice not made yet, as a birth date against a grade, counts where some option of that choice passes,
if a constant of the check lists the options. Values it takes go first and those
it refuses last; a check that uses a library says nothing. It runs in a blank page in a browser
context of its own, offline, with every request blocked and no access to the app, its cookies or the
network. One that does not end within 3 seconds is dropped, with its page.

A form that stays as it was, or says what is wrong, is pressed again with other values. A field whose
complaint went keeps its value; those still marked or with a message by them change. Where nothing
tells which field is wrong, one is changed at a time and put back if that lessens nothing. It goes on
for up to 30 presses (3 for a form that signs in when other roles are signed in, or whose button
nothing happens on). A form that already took nothing in this run gets 2 more when it said why, and
none when it said nothing; the values that got through a form are the first it is given when met
again. A field that one value brought up is listed though the accepted value takes it away. `reach` keeps only what worked. A request that writes and is accepted, or
blocked, ends it. A form that still takes nothing is listed in the report with the field and its message, also when the
same button got through an earlier step (without a message, only when it asked other things), and,
field by field, with what became of the checks of its source: none found, none could run, no value
tried passes them, or a value passes them;
controls not reached that are written in
its file, or in a part only that file imports, say so. Give the right values in `values`. A sign-in
form that refuses invented values is not listed when other roles are signed in already.

### Roles and sessions

A role is credited with a control only when the recorded path works for it. A route that sends a role
elsewhere, such as the sign-in page for someone signed in, records nothing for that role there. What
shows after a role signs out is not that role's either, as long as some role starts signed out (one
without `storageState`).

The file of `storageState` is what Playwright saves, with one addition: an app that keeps its session
only for the tab needs it as `sessionStorage`, beside `localStorage` and in the same form, since Playwright
leaves it out. The guide `skills/map-app/references/sign-in.md` has a script that saves all of it.

### Records of one kind

The addresses of the records of one kind are one screen, such as `equipment-detail` with the path
`/equipment/:id` and the address of one record as its `example`. The pattern comes from the routes the
source code declares (`<Route path="/equipment/:code">`, `{ path: ':id', element }`, `` path={`/f/${id}`} ``);
pages loaded by `import.meta.glob`, `require.context` or an `import()` of a name made at run time
belong to the app. Without declared routes,
from the links of the rows or cards of one list that differ in one part, when each has a digit, or
three or more are hyphenated words under the list's own address. Numbers, UUIDs and long hexadecimal
parts are always record ids. One record is opened, plus one of each other state, or three where
nothing on the list tells them apart; `reach` starts at a real address, and a flow's `start` must too.

### Records in different states

When a click on a row or card opens a menu, a dialog or a screen, it is tried again on one row of each
other state. A column whose texts are values the source uses (compared with, or listed in a union or
a list of constants; `awaiting_approval` matches "Awaiting approval") says a state however many it
has: such columns go first and open up to ten rows per list. Otherwise a state is what a column says
when it says up to five different things, or up to ten that repeat, such as a status; at most three
rows are opened for those, the column with the fewest first. A state that first shows up later, after
a filter, a choice or on another page of the list, is opened from where it showed up, and each tab has
a row of its own opened, whatever its columns say. On the detail screen of such a record its tabs are
opened too, since what the state allows may sit behind one. Every role opens the records any role opened, where
it sees the same row, so that a button that depends on a record's state is listed with all its roles. A menu or dialog that is
named after its record, such as "Actions for Flat 4", is one for all the rows: the record is left out
of its name and of the ids in it. What the buttons of the row say is not the record, so "Register
result" and "Return result" stay two dialogs; and under another tab, a button with another wording in
the same place is another control. `reach` then names the row. The screen and dialog of another record count as
those of the first, so they add only the controls that differ. On a detail screen the record's id and
the longer texts of its row are also left out of the names of dialogs, and a link that says one of
them, such as a breadcrumb or the link to its building, is one control, `<screen>.record`, located by
its place.

### Shared layout and custom lists

A link drawn outside `<main>` without any landmark around it, as in many side menus, is part of the
layout too, and so is a link inside a `nav` even where the whole layout is one `<main>`.
A breadcrumb in the main content is not: it belongs to its screen, even where a menu has the same link.

- A control in a header, navigation, sidebar or footer outside the page's `<main>`, and what it
  opens, is one control, explored once per role. Its id starts with `layout.`, one screen file lists
  it, and `alsoOn` names the other screens that show it. Without a `<main>` element, sidebars and
  navigation still count, as do headers and footers that do not hold the page's `<h1>`. The one menu
  button of such a region is one control whatever its name, such as the signed-in user's.
- A button that opens a custom list (`role="listbox"`) is one `combobox`, like a native select: its
  options are values, a few are chosen, and a `select` step works on it. So is the button inside a
  wrapper that says it opens the list; a search box in that popup is a text field of its own, and
  what a choice is drawn with (such as a link) is not another control.

A list written in the code and given to a component that draws it, such as
`<Radios options={['Card', 'Cash']} />`, gives one control for each item (arrays of texts, objects or
pairs, written there, in a constant or imported); items that cannot be read are one entry, named
`{each of ...}`.

Arrows in a name, such as a sort mark, are ignored when names are compared. In code, `scan` names a
field by the label of the component around it (`<Field label="Quantity">`, a `<Label>` beside it).
Props named for a label count too, by their shape: `labelText`, `titleText`, `fieldLabel`,
`buttonLabel`, `accessibilityLabel`, `iconDescription` and the like, but not `errorText`,
`labelTestId` or the state texts `labelA` and `onLabel`. A control it cannot name is reported as "no
name found in the source", with a hint: its `name` or `id`, or else its handler or icon.
Buttons, links, menu entries and boxes of a component are also named by its `text`
prop. A library's component with a `placeholder` and a value or change handler is a text field.
A component of a library whose name ends in `Select` is a select; a group linked to its field by
`fieldId`, `controlId` or `htmlFor` names it; a name given as elements
(`title={<TabText>Summary</TabText>}`) is read from the text inside; and a button text given as a prop
(`okText`, `nextButtonText`, `footer={{ primaryButtonText: 'Save' }}`) is a button in the code, unless
a control of that name is already listed in the file. A name is
called computed only when the source has an expression there.
In a template, what is between `{{` and `}}`, and what is bound to an attribute that names a control
(`[attr.aria-label]`, `[title]`, `:placeholder`), is read as an expression: its fixed words make a
pattern, and the two sides of a condition are both names it may have.

### Rows, cards and data

- Cards or sections that repeat beside each other count as rows do, when they name a control alike
  or each links to its own record. Names that are only data (starting with a time or a date, "Page 2",
  or siblings differing by a number) make one control.
- In `report`, several controls seen for one repeated place in the code with a changing name are one
  entry.
- `scan` lists what each call of a local function returning JSX makes, with the texts passed to it.
  The list and options of a combobox are part of it, and only the links of routing libraries are
  controls.

### Rows, and where a control is written

- A control repeated in the rows of a table or list is one control. A button that takes the place of
  another in the same cell (Edit becoming Save) is a control of its own when most rows share the usual
  wording, once the texts of the row and numbers are set aside. Where no wording is the usual one,
  buttons that say what they do and nothing about their row ("Hand over", "Set aside") are still
  different controls; names that read as data (a person, a title, a code) stay one.
- `source` is the place in the code. When several places share a name, it is the one in the same file
  as the controls of that screen and dialog that have only one, or else in a file that imports or is
  imported by it. When that does not decide, there is no `source`.
- An element created in code and never added to the page, such as a download link, is not a control.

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

### States that no move showed

This is off by default: set `"limits": { "forceTries": 300 }` to run it. It is worth trying when
coverage leaves controls unreached behind a step or a state that exploring cannot get to, for example
a wizard that asks for a code only the server knows; on most apps it finds nothing and adds about a
minute per role. It needs React and its development build (a Vite or similar dev server). After exploring, `explore`
looks again at screens with controls in the code that were not reached (this needs `scan` to have run)
or with a form that took no values. It sets one number, boolean or string of a component at a time
(strings only to values the source compares them with), goes one level deeper from a state that
showed something, and puts it back. It forces the app's own components first, and of a library's only
those named like a wizard, step, tabs, form or flow. Nothing is clicked in a forced state, and every request other
than GET and HEAD is blocked and counted, whatever `writes` says. It then tries the forms that may
lead there again with other values. A compiled build or a page without React is skipped, and the
output says so.

A control counts only when a real path to it was replayed; forced states are never written as paths.
What was seen only when forced is listed in `forced` of `coverage.json` and under "Exists, but no way
to it was found" in the report, with its screen, roles, the state that showed it and the source line
when known. It is not confirmed coverage, `find` marks it as such, and `validate` rejects a flow that
uses it.

### What the report says

A control without a fixed name, such as a checkbox repeated in every row, carries a `locator` instead.

When something is not reached that the code shows only under a condition, such as a later step of a
wizard, the report also lists every name written under that condition that nothing in the browser
had (props, and label functions such as `labelNext: () => 'Next month'`; `behind` in
`coverage.json`), since a library may draw controls from them.

Every control in the code is `confirmed`, `unreached` (with a file, line and reason) or `uncertain`;
every control seen in the browser is `confirmed`, `observed` or `uncertain`. The two sides each add
up to their total. The percentage is the share of controls in the code that were confirmed; it is not
given when there is no source or some of it cannot be read. A control without a fixed name is
`uncertain` only when something seen on a screen of its own file could be it; otherwise it is
`unreached`.

### Limits

- `validate` counts writing requests sent to allowed origins only, and not those of page loads and
  `goto` steps. A request sent later than about a second after a step may go unnoticed. Native
  confirm dialogs are dismissed, so a flow that needs one accepted cannot pass.
- Per screen, an unreached control counts for the screens that have confirmed controls from its file.

- Names computed at run time are followed only through constant lists. Messages held in variables stay `uncertain`.
- `conditions` are those written around a control or around the place its element is added; a condition
  on the component that contains it is not carried along.
- Which repeated things are data is judged from their shape: fixed buttons with the same name in
  several cards count as one, and records named only by their text in plain sibling elements without
  a class stay apart.
- State kept outside React components, objects and lists in state, and controls that need two
  unrelated states at once are not forced.
- A value that no one could guess, such as an existing code, needs to be in `values`. So does one
  whose rule is only on the server and is not put in words. Without the source, a field that says
  nothing about why it is wrong is often not passed.
- A calendar where two days must be picked one after the other is not completed.
- A state that only shows as a colour or an icon is not told apart.
- Controls that only appear on hover, drag or keyboard shortcuts, and content inside frames or canvas, are not explored.
- A role given in the query is not re-added when the app reloads a page without it.
- A card that is the only one of its kind on the page is not taken for a card, unless it is an
  `<article>` or has one of the roles above. A card told apart from its neighbours by different classes,
  not extra ones, may be read together with the column around it.
- Controls repeated in rows are told apart by column, position and shared wording. With a single row
  on the first load, a button that replaces another there is recorded as the same control.
- A replay that waits to write has already seen the page; what that page asks for while another
  replay writes may show the other's change.

## The format

A map is made of `screens/<id>.json` files (the controls of each screen) and `flows/<id>.json` files
(the steps of a task). `parseScreen` and `parseFlow` report every problem with its file, line and column;
`checkMap` checks that the files agree with each other.

The `path` of a screen, and every `goto` and `start`, is the address after the origin. An app that
keeps its address after a `#` is written as the browser shows it: `/#/orders`.

### A flow

```json
{
  "version": "1",
  "id": "orders.open",
  "goal": "Open one order",
  "role": "manager",
  "status": "draft",
  "start": "/orders",
  "steps": [{ "click": "orders.number", "row": "WS-1003" }],
  "expect": { "visible": "order.back", "text": "Battery drains", "gone": "Load more" }
}
```

A step is one of `goto`, `click`, `fill` (with `example`), `select` (with `option`) and `waitFor`.

All but `goto` take `row`, which says which of several repeated controls is meant:

```json
{ "click": "board.complete", "row": "Bruno" }
```

It is a text of the row or card around the control: a table row, a list item, an `<article>`, an
element with role `article`, `group` or `listitem`, or a box like its neighbours (the same tag and
classes, extra classes aside). Its accessible name counts as part of its text. Exactly one row or card
must contain the text.

When some of the repeated controls have the text in their own accessible name, those are meant,
wherever they stand, in a row or not: `"row": "13 de agosto"` picks that day of a calendar, not the
first of its week. A text never matches inside a longer number ("3 de agosto" is not in "13 de
agosto"), and where it is found as a whole word, that wins over a part of one. When controls with
different names are left, the step fails as ambiguous and lists up to four of them.

`expect` holds any of `visible` (a control), `text`, `gone` and `still` (a text, or a list of texts
that must all hold), and `row`; `still` alone is not enough, as it does not show that a task worked:

```json
{ "text": ["Order saved", "WS-1003"], "gone": "Load more" }
{ "row": "Bruno", "text": "Completed" }
```

`row` narrows `visible`, `text` and `still`, all of those given, to that row or card; `gone` is
always about the whole page. Exactly one row or card must contain the `row` text, and each `text` must
be in it. The names of the sections around it count too (their `aria-label`, `aria-labelledby` or only
heading below level 1), so the second example proves that Bruno's card is now in the "Completed"
column.

A text such as `"Packages: 3"` also holds when the page, or the row or card with `row`, has "3" as all
of the value under the heading "Packages": the header of a column, the term of a description list, or
a label alone in a box with its value.

All that are given must hold, and must prove something: `visible` and each `text` must not hold before
the first step, each `gone` must have been on the page at some point, and each `still`, which says
what the task leaves as it was, must be on the page before the first writing request (at any moment in
a flow that writes nothing) and again at the end.

`checks` lists other places where the result must show, such as the cash register after a payment:

```json
"checks": [
  {
    "goto": "/register",
    "steps": [{ "click": "register.tab-movements" }],
    "expect": { "row": "Payment C02", "text": "Amount: $ 300" }
  }
]
```

Each has `goto`, optional `steps`, none of them with `"effect": "write"`, and an `expect` like the one
above, where `still` alone is enough. They are for `validate`, not steps of the guide. Once the flow's
`expect` holds, each is opened in turn and must hold too. Each also runs once before the first step, on
a page of its own: `visible` and `text` must not hold yet (nor do they when a step of the check cannot
be done yet, as for a record that does not exist), and `gone` and `still` must. A check that sends a writing request fails the flow. With
`writes: "block"` a flow that writes stays partial and the checks after it are not run.
