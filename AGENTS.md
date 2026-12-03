# AGENTS.md

Conventions for anyone working in this repo: the team and AI coding agents (Claude Code, Codex, Copilot and others). Read this before making changes.

## Project

INTEX Fall 2026, team 02-03. The client is Solomon Rise & Care Association (SRCA), a non-profit in the Solomon Islands. The project has three parts:

1. **Public website** for donors, funders and partners.
2. **Staff admin portal**, which must work well on phones.
3. **Field agent app**: an installable web app (PWA) for staff in the Solomon Islands, who often have no signal.

Everything is due Thu 3 Dec 2026, 11:59 PM. Presentations are Fri 4 Dec.

## Stack and architecture

- Node.js 20+, Express 4, EJS views, Knex + PostgreSQL. Get the shared connection with `getDb()` from `lib/db.js` (returns `null` when no database is configured, so pages must handle that).
- One Express app (`server.js`) serves:

| Area | URL prefix | Code |
|---|---|---|
| Public site + staff login | `/` | `routes/public.js`, `views/public/` |
| Staff admin portal | `/admin` | `routes/admin.js`, `views/admin/` |
| Field app | `/field` | `field/` (self-contained) |

- **Deployment:** AWS Elastic Beanstalk behind a load balancer, with RDS PostgreSQL in private subnets and S3 for photos.
- **Planned services:** SES for email, Google OAuth for sign-in, the Claude API for inquiry triage, Leaflet + OpenStreetMap for the map.
- Config comes from environment variables. In production, database credentials come from AWS Secrets Manager through Beanstalk environment properties.

## Run

```bash
npm install
npm run dev      # http://localhost:3000, restarts on file changes
```

## Folder rules

- `routes/`: one Express router per area. Keep route handlers thin.
- `views/partials/`: shared head, header, footer and icon sprite for the public site and admin portal.
- `views/public/`, `views/admin/`: page templates. Partials that start with `_` belong to one area (for example `views/admin/_flash.ejs`).
- `lib/display.js`: null-safe formatting helpers. Every template can use them as `display`.
- `data/site-content.js`: placeholder content until the database exists. See "Data rules" below.
- `public/`: static files for the website and admin portal, served at `/static`.
- `field/`: the field app. It has its own router, views, CSS, JS, manifest and brand icons, served at `/field/static`.
  - **Never** import website views or CSS into it, and **never** link to it from the website.
  - It should be possible to deploy it on its own later.
- `design/`: design source files (screens, prototype, brand). The app never serves from here. Copy any asset you need into `public/` or `field/public/`.

## Data rules

- **Hard-coded content uses only real SRCA facts.** Text and figures written into code or templates (not the database) come only from:
  - the kickoff deck (`Solomon Rise & Care - BYU IS Students.pdf`)
  - SRCA's founders bio (`SRCA Founders Bio.docx`), for the founders section
  - the contact details in the design
  - the INTEX brief

  Anything else in code stays `null` or `[]` until it comes from the database.
- **Sample data lives only in the database seed (team decision, 2 Dec 2026).** For demos, testing and IS 402, the database may hold made-up sample data. It comes only from `db/seed/sample-data.sql`, loaded with `npm run sample:load`.
  - Every sample row is tagged (see the header of that file) so `npm run sample:remove` deletes exactly those rows.
  - Run `sample:remove` before SRCA enters real data.
  - Add new sample rows to that file with the same tags, never by hand in production.
- **Handle missing values.** Show every value through `display.text`, `display.number`, `display.money`, `display.date`, `display.list` or `display.initials`.
  - Empty lists show an `.empty` state with a sentence saying what will appear there and when.
  - A page must never show `null`, `undefined` or `NaN`, or leave a blank where a value belongs.
- **Results come from data.** Public results should eventually be calculated from approved field entries, each with an as-of date. Until then they come from SRCA's program data, with the source and as-of date shown.
- **CRM records are never deleted.** Contacts and donors can be added and edited only. Don't add delete routes or buttons; retire a record with a status field.
- **CRM columns come from the ERD tables.** Contacts use `Beneficiary`, donors use `Donor` and `Donation`, inquiries use `Inquiry` (see `lib/crm.js`, `lib/inquiries.js`). Add new columns with a migration, not by guessing.
- **Consent:** every story and photo records who gave consent and when. Photos of children need a guardian's consent. Withdrawn items must come off the public site.

## Unfinished work

Mark every unfinished piece with a searchable tag:

- `TODO(database)`: needs Knex/PostgreSQL.
- `TODO(auth)`: needs sign-in work (Google sign-in itself is built; see README "Sign-in").

Forms that don't save yet must say so on screen with a `.devnote` ("Development note: … isn't connected yet"). Never show a fake success message.

## Code style

- CommonJS (`require`), 2-space indentation, single quotes, semicolons.
- **Comment the why, not the what.** IS 403 grades comments that explain decisions.
- Validate every form on the server, and re-render the form with the user's values and a list of errors. Browser JavaScript is only an enhancement; every page must work without it.
- EJS: use `<%= %>` for any user or database value. Use `<%- %>` only for `include(...)` or HTML the code itself built.
- Keep secrets out of git: `.env` is ignored. Add an `.env.example` when variables are introduced.
- **Keep interface text necessary.** Use only text needed for navigation, actions, accessibility, errors, legal requirements or essential context. Avoid filler, redundant instructions and unnecessary success messages.

## Design system

The source of truth is `design/brand/README.md` (taro leaf logo). Where it conflicts with `design/README.md` (the older prototype tokens), the brand README wins.

- **Colours** (CSS variables in `public/css/site.css` and `field/public/field.css`):

| Variable | Hex | Use |
|---|---|---|
| `--blue` | `#0051ba` | Flag blue |
| `--navy` | `#0b2a5b` | Navy |
| `--green` | `#215b33` | Leaf green |
| `--sun` | `#fcd116` | Accents and badge backgrounds only; never text on white |

  Use the variables; don't hard-code hex values in templates.
- **Logo:** the taro leaf mark is an SVG symbol in each icon sprite (`views/partials/icons.ejs` and `field/views/partials/icons.ejs`).
  - `#logo` goes on light backgrounds, `#logo-rev` on blue or navy.
  - The public header uses the mark plus a Montserrat 800 wordmark: "Solomon" in navy, "Rise & Care" in green.
  - Don't recolour or stretch it. Minimum size is 24px for the mark and 120px wide for the full logo.
- **Type:**
  - Public site and admin portal: headings in Montserrat 800, body in a system sans serif.
  - Field app: system fonts only, to save data.
- **Signature detail:** the diagonal flag stripe (`.stripe`) under each header.
- **Status chips:** always pair an icon with text, never colour alone.

## Accessibility (WCAG 2.2 AA)

- Tap targets are at least 44px; the field app uses 48px.
- Every input has a `<label>`. Hints are linked with `aria-describedby`.
- Images that carry meaning have useful `alt` text. Decorative images and SVGs use `alt=""` or `aria-hidden="true"`.
- Mark the current page with `aria-current="page"`. Keep the skip link and the visible `:focus-visible` outline.
- `[hidden]` is forced to `display: none !important`. Use the `hidden` attribute to hide things, not inline styles.

## Performance (Solomon Islands conditions)

- Design for a low-cost Android phone on slow 3G first, then scale up.
- Any page used in-country stays under 1 MB on first load, with readable content within 5 seconds on slow 3G.
- Use WebP photos, sized for where they're shown. Use `loading="lazy"` below the fold.
- Nothing used in-country depends on video or large downloads.
- The field app works offline: `field/public/sw.js` caches the pages and `field/public/outbox.js` queues entries in IndexedDB with a client-generated ID per entry, so syncing never creates duplicates. Service workers need HTTPS (or localhost). When you change a field asset, bump `VERSION` in `sw.js` so phones pick it up.

## Audit logging

Anything that changes access, approves or rejects field entries, publishes or withdraws a story, edits a CRM record or exports data must write an audit event with `lib/audit.js`:

- `audit.record(trx, req, {...})` inside the same transaction as the change, when the change must never happen without a record (access changes, approvals).
- `audit.log(req, {...})` (best effort) everywhere else.

Never put passwords, tokens, session IDs or beneficiary details (names, notes, GPS) in an event; use record IDs. Don't log anonymous public visitors. Admins read the log at `/admin/audit`, and the database refuses edits and deletes (`db/migrations/004_audit_log.sql`).

## AI features

- A person approves every AI output before it reaches anyone outside SRCA.
- Never send beneficiary personal information, or photos without consent, to an AI service.
- Call AI APIs from the server only. API keys live in environment variables or Secrets Manager.
- Every Claude call goes through `lib/ai.js` (it never throws, so a failure falls back to doing it by hand). Don't add a second place that calls the API.
- Text a stranger wrote goes to the AI fenced in tags and is treated as data; the answer is checked against fixed lists; `lib/factguard.js` flags anything not in the source material. See `docs/ai-features.md`.

## Git workflow

- **Never commit directly to `main`.** Branch from `main` with `feature/<short-name>`, `fix/<short-name>` or `design/<short-name>`, then merge through a pull request. IS 404 needs a merged feature-branch PR as evidence.
- Commit messages are imperative and short: "Add donor follow-up filter", not "added stuff".
- Before pushing, run the app and click through the pages you touched at phone width (about 390px) and desktop width.
- Don't commit `node_modules/`, `.env`, database dumps or credentials.

## AI disclosure

The team must submit an AI disclosure statement. When an AI agent writes or changes code, the commit should say so (for example with a `Co-Authored-By` trailer), so the team can report its AI use accurately.
