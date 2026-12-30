# Brain Dump

A notes app for days and projects. A new notebook starts either as a paper planner, whose tabs
are plain tables (the days of a month, the months of a year, a ledger with running totals, a
list), or as a notebook of projects with a desk for today. You type straight into it, it works
offline, and every version of every note is kept.

Accounts are by invitation. The hosted copy runs at https://notes.slawek.page.

## Features

- Tables for days, months, yearly items, ledgers and lists grouped by category, with totals,
  averages and running sums where a table asks for them.
- Notebooks of projects: a desk with the week's hours, one to-do list and today's line of every
  project, and a tab per project with a journal, whose day holds a line or pages, and sections
  such as findings, literature and ideas. A project starts from a template (research, sport,
  blank) or one saved from a project. Days and entries take bullet points: "- " starts one.
- Hours from Clockify: with the account's own API key, a project can take its journal's hours
  from a Clockify project. The server reads them at most every five minutes while the app is
  open (a free Clockify workspace allows 30 requests an hour) and writes only the days that
  changed, with their history. Nothing is written to Clockify.
- Sport: a line a day (what was trained, the run, the weight) and a summary of this and last
  week and month, with the parts trained and the newest record of each exercise. A day written
  as a rest ("REST", "odpoczynek") is not counted as a day of training.
- Read-only share links: one project for someone without an account, such as a supervisor. The
  server sends that project only, never the to-do list, and a link can be switched off.
- Offline first: notes are saved in the browser and sent to the server when there is a
  connection, also after weeks offline.
- Nothing is lost: every change is a new version (a typo fixed while typing is not a change of
  its own), the database refuses to delete or overwrite history, and the History panel brings
  back any earlier value or table layout.
- Export of all notes to a ZIP with Excel and CSV files.
- An assistant that changes the tables or the projects, or writes a note when asked, typed or
  spoken: in a table, or in a project a line of its journal, an entry or a to-do. It sees the
  layout of the notebook; of the notes, only one it would write over (it asks first) and the names
  of the items in a yearly table it writes in. What it writes is a new version like any other.
- Tables can also be changed by hand: a new tab of one of four kinds, new columns, and tabs,
  columns and the rows of a yearly table moved or hidden. Hiding keeps what was written.
- English or Polish, per account.

## How it is built

Preact, TypeScript and Vite in the browser, with the notes in IndexedDB. Cloudflare Pages
Functions (Hono) and a D1 database on the server. Google sign-in, checked on the server. The
assistant calls the Anthropic API from the server only.

| Folder       | What is in it                                                            |
| ------------ | ------------------------------------------------------------------------ |
| `src/core`   | layouts, dates, formulas, ledgers and lists, with no browser code        |
| `src/app`    | the views, the offline store, sync, the History and Assistant panels     |
| `src/modern` | the notebook of projects: the first screen, the desk, projects           |
| `src/share`  | the page a share link opens, apart from the app                          |
| `src/export` | the ZIP export                                                           |
| `server`     | the API: sign-in, sync, layout versions, history, assistant, share links |
| `functions`  | the Pages Functions entry that serves `server` under `/api`              |
| `migrations` | the D1 schema, with the triggers that keep history                       |
| `scripts`    | admin commands and backups                                               |
| `e2e`        | browser tests (Playwright) on seven screen sizes                         |

## Running it

Node 24 is needed.

```sh
npm install
npm run demo        # the app with a made-up notebook and no server
```

With the API and a local database:

```sh
npm run migrate     # creates the local D1 database
npm run api         # the functions and the database, on port 8788
npm run dev         # the app; /api goes to port 8788
```

Google sign-in only works from the origins of the OAuth client. For local work, put the ID of a
client that allows `http://localhost:5173` into `.dev.vars` as `GOOGLE_CLIENT_ID`, make an invite
with `npm run admin -- invite --local`, and open its link with `http://localhost:5173` in place of
the hosted address. Connecting Clockify needs a `CLOCKIFY_SECRET` there too (see Deploying).

Tests:

```sh
npm run check       # TypeScript
npm test            # unit tests: the app on Node, the server in workerd
npm run test:e2e    # browser tests against the demo
```

`DEMO_NOTEBOOK=notebook.json` opens another notebook in the demo and in the screen tests: a JSON
file with its `layout` and its `cells` as `[page, row, column, value]`.

## Deploying

On a free Cloudflare account:

1. `npx wrangler d1 create brain-dump`, then put its `database_id` into `wrangler.jsonc` and run
   `npx wrangler d1 migrations apply brain-dump --remote`.
2. Make a Google OAuth client (web application) for your site's origin and put its ID into
   `wrangler.jsonc` as `GOOGLE_CLIENT_ID`.
3. `npx wrangler pages project create brain-dump --production-branch main`.
4. Set the secrets with `npx wrangler pages secret put <name> --project-name brain-dump`:
   `ANTHROPIC_API_KEY`, `AI_EMAILS` (the accounts that may use the assistant, comma separated)
   and `CLOCKIFY_SECRET` (see below).
5. `npm run deploy`, then add the custom domain to the Pages project.

To update, apply new migrations first (`npx wrangler d1 migrations apply brain-dump --remote`),
then `npm run deploy`: the new code may read columns that only the migration adds.

`AI_BUDGET` caps what the assistant may cost a month, all accounts together, in dollars:
`5, 2027-01: 20` means 5 a month and 20 in January 2027. `AI_DAILY_LIMIT` sets the requests per
account a day (40 when not set).

`CLOCKIFY_SECRET` is what the Clockify keys in the database are encrypted with: 32 random bytes
in base64. This makes it and sets it without showing it:

```sh
openssl rand -base64 32 | npx wrangler pages secret put CLOCKIFY_SECRET --project-name brain-dump
```

Without it no Clockify key is taken. If it is lost or replaced, the keys kept can no longer be
read, and each account connects Clockify again.

## Admin

The site has no admin pages. Admin work goes through Wrangler, with the Cloudflare login of the
account that owns the database:

```sh
npm run admin -- invite <email>                # a link for one new account, valid two weeks
npm run admin -- accounts                      # who has an account, and how much each keeps
npm run admin -- room <email> <MB>             # lets one account keep more than 150 MB
npm run admin -- export <email> <file.zip>     # all notes of an account, with their history
npm run admin -- backup <folder> [email ...]   # a checked copy, see below
npm run admin -- import <copy.zip> <email>     # sends a copy's notes back, see below
```

The full list, with `move`, `signout`, `layout`, `setlayout`, `seed`, `epoch` and `budget` (what
the assistant spent this month), is at the top of [scripts/admin.ts](scripts/admin.ts).

## Backups

- D1 Time Travel can put the whole database back to any minute of the last 7 days (30 on a paid
  plan).
- `npm run admin -- backup <folder>` makes a dated folder with a copy of every account (the same
  ZIP the app exports) and the database as SQL. Every copy is read back and checked, and the
  command fails when any count went down since the copy before. The SQL file holds all of the
  database, so keep it where only you can read it; the Clockify keys in it are encrypted, and
  reading them takes `CLOCKIFY_SECRET`. With emails, only those accounts are copied and the SQL
  file is not kept. Run it on a schedule (Task Scheduler, cron), from a checkout of its own that
  you update at each release, so it never runs half-finished changes. One account that can't be
  copied is reported, and the others are still copied.
- `npm run admin -- import <copy.zip> <email>` sends the notes of a copy back through the API,
  as a device would: nothing newer is overwritten and nothing is deleted. Without `--yes` it only
  says what it would send. It sends at most a day's allowance of the account; run it again the
  next day for the rest.
- After the database is put back to an earlier state, apply the migrations again
  (`npx wrangler d1 migrations apply brain-dump --remote` runs only those it is missing), then
  run `npm run admin -- epoch --yes` at once, before the app is used again. It makes every device
  send all its notes again, so nothing typed since is lost. It also signs everyone out and
  switches off every share link and open invite and removes Clockify keys, since the old state
  would open them again; a `move` made since has to be made again. A device that finds the
  database behind it does the same for its account by itself, but only until other devices have
  written more than the put-back took away; that is why `epoch` can't wait. Each device then
  offers its layout once. When it is newer than the database's, it becomes the newest again.
  When it would hide notes in a layout saved since, or the database has reached its number with
  another layout, it is kept in History instead, where it can be brought back.
  Versions typed since the copy stay in each device's own history; a copy saved on the device
  and `import` bring them back.

## Security and privacy

- New accounts need an invite. The first account that opens a link uses it up, also one that
  exists already, so a link can't be passed on. Google ID tokens are checked on the server, and
  an account stays with the Google account that first signed in to it, so an address that
  passes to someone else doesn't open its notes. The session is an HttpOnly `__Host-` cookie
  whose hash is all the server keeps.
- Writes are accepted only as JSON from the site's own origin.
- One account may save 3,000 new versions of notes and 200 layouts a day (UTC) and keep 150 MB
  of the database in all ([server/allowance.ts](server/allowance.ts)), so it can't use up the
  free database's daily writes or its space for the others. Past that, the device keeps its
  edits and says why; `admin room` gives one account more room without a new release.
- Only the accounts in `AI_EMAILS` can use the assistant, within the daily limit and the monthly
  cap. The API key never leaves the server.
- A Clockify key stays on the server: it is never sent back to a browser, a copy or a share
  link, and disconnecting removes it. The database holds it encrypted (AES-GCM) with
  `CLOCKIFY_SECRET`, which is not in the database, so a copy of the database gives no key away
  ([server/clockify.ts](server/clockify.ts)). A key connected before keys were encrypted is
  encrypted the next time it is used.
- A share link's key is random and only its hash is kept. The page asks for the project with
  the key in a header, and the server answers with that one project, read-only, at most 300
  times a day for all of an account's links together ([server/share.ts](server/share.ts)), so
  a flood can't use up the database's reads of the day. An account has at most ten live links,
  and one switched off stops at once.
- No analytics, ads or tracking. Search engines may show the start page and the privacy page
  only, never a page a share link opens. See [the privacy page](public/privacy.html).
