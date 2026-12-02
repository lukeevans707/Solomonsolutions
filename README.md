# Solomon Rise & Care Association

INTEX Fall 2026, team 02-03. This project serves Solomon Rise & Care Association (SRCA) through a public website, a staff portal and a field agent app.

**Development prototype:** authentication and form storage are not connected. Do not use it for real personal information or deploy it as a secure production application.

## Requirements and local setup

Install Node.js 20 or newer and npm. A database is optional for local development; without one, the impact map shows a development note.

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. `npm start` runs without auto-reload. Set `PORT` to use another port; `/healthz` returns `ok`.

## Deploy to AWS

See [infra/README.md](infra/README.md). One CloudFormation template (`infra/srca-stack.yaml`) builds the VPC, load balancer, Elastic Beanstalk, RDS, Secrets Manager and S3 in Sydney (`ap-southeast-2`).

## What's here

One Express app (Node + EJS) serves three separate areas:

| Area | URL | Code |
|---|---|---|
| Public website (donors, partners) | `/`, `/about`, `/accountability`, `/impact-map`, `/get-involved`, `/contact` | `routes/public.js`, `views/public/` |
| Staff login (linked from the public site) | `/staff/login` | `routes/public.js` |
| Staff admin portal | `/admin/contacts`, `/admin/donors`, `/admin/editor` | `routes/admin.js`, `views/admin/` |
| Field agent app (separate module) | `/field/login`, `/field/contacts`, `/field/contacts/:id`, `/field/events/new` | `field/` |

- **The field app is self-contained** in `field/`, with its own router, views, CSS, script and web app manifest. Nothing on the website links to it. It loads no web fonts, to keep it light on slow mobile data.
- **Styles** follow `design/brand/README.md` (the taro leaf logo, flag colours, Montserrat headings with Atkinson Hyperlegible body text) and the layouts in `design/`.
- **Conventions** for the team and AI agents are in [AGENTS.md](AGENTS.md).

### Project layout

- `server.js` mounts the three routers, serves public assets and exposes the health check.
- `routes/` and `views/` contain the public and admin routes, templates and shared partials.
- `public/` contains website and admin styles and images, served under `/static`.
- `field/` contains the field router, views, assets and manifest, served under `/field`.
- `data/site-content.js` contains verified placeholder content; `lib/display.js` formats missing values.
- `design/` contains brand and prototype source material; `infra/` contains AWS deployment files.

### Configuration

`PORT` changes the listening port. `FORCE_HTTPS=true` redirects HTTP to HTTPS behind the configured load balancer. For local PostgreSQL, configure `DATABASE_URL` in `.env`; `npm run dev` loads it. On AWS, the shared database connection reads credentials from `DB_SECRET_ARN` and uses the stack's `DB_HOST`, `DB_PORT` and `DB_NAME`. See [infra/README.md](infra/README.md). Never commit credentials or `.env` files.

The impact map reads approved field entries with coordinates from the PostgreSQL schema in `db/schema.sql`. It rounds coordinates before sending them to browsers. Rounded locations and 2 km circles do not guarantee anonymity or show exact project boundaries.

## Current state (not wired up yet)

- **Database:** the impact map can read approved field entries from PostgreSQL. Other data and forms remain unconnected. `data/site-content.js` holds SRCA-provided figures and design contact details.
- **Missing values never show as blank or "null".** Every value goes through `lib/display.js` (`text`, `number`, `money`, `date`, `list`, `initials`), which shows a placeholder or an empty-state message instead.
- **CRM tables and forms** (Contacts, Donors) have a placeholder instead of column headings until the ERD is final. Records can be added and edited; there is no delete route on purpose.
- **Sign-in:** Google sign-in protects `/admin` and `/field`. See "Sign-in" below.
- **Forms:**
  - The inquiry form and field event form validate on the server but don't save anything yet.
  - The Editor (success stories) doesn't save either.
  - Each of these shows a "Development note" so no one thinks data was stored.
- **Photo uploads** are disabled until S3 is connected.
- **Field offline support** is not implemented: the manifest alone does not provide a service worker or an IndexedDB sync queue.
- **Contact page** offers SRCA's supplied email and office address. It does not collect or store messages.
- **Automated tests:** no test or lint script is currently defined in `package.json`.

Search the code for `TODO(database)` and `TODO(auth)` to find each place to connect.

## Cookies (IS 403)

`lib/cookies.js`. On their first visit, public visitors see a consent banner: **Essential only** or **Accept all**. It works without JavaScript. The choice can be changed at `/cookies`, which is linked from the footer and the privacy policy.

| Cookie | Type | Purpose |
|---|---|---|
| `srca_consent` | Essential | Remembers the visitor's choice (6 months) |
| `srca.sid` | Essential | Staff/field sign-in session (only set when someone signs in) |
| `srca_prefs` | Optional | Remembers the visitor's last Get involved choice (interest and organization type) to pre-fill the form; never their name, email or message |

All three are `HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS. Choosing Essential only deletes `srca_prefs`.

## Sign-in (Google)

Staff and field agents sign in with Google (`lib/auth.js`). Google proves who someone is; the **`StaffAccount` table decides who gets in** and with which role:

| Role | Can use |
|---|---|
| `admin` | Everything |
| `editor` | Staff portal (`/admin`) |
| `viewer` | Staff portal, read-only (form posts are blocked) |
| `field` | Field app (`/field`), with a 30-day session for offline work |

The staff portal applies more specific permissions: admins can manage all areas; editors can view contacts and donors but can create, edit and publish stories; viewers can read all three areas. Publishing is allowed immediately, but story saving still needs the database integration.

- **Give someone access:** admins use **Staff access** (`/admin/staff`) in the admin portal to:
  - add a person, by email, name and role
  - change a role
  - turn access off or on (nothing is deleted)

  The person then signs in with the Google account for that email; their Google ID is linked on first sign-in. The same rules apply from the command line: `npm run staff:add -- person@example.com editor "First Last"` (or `… off`).
- **Safeguards:**
  - There must always be at least one active admin.
  - Admins can't change their own access.
  - A changed role or turned-off access signs that person out right away.
  - Every change is logged with who made it (server log / CloudWatch, prefixed `[staff-access]`).
- **First admin:** `StaffAccount` starts empty. Put your email in `ADMIN_EMAILS` (`.env` locally, or the `srca-0203/app` secret on AWS) and sign in once; your account is created as admin. Remove the email afterwards.
- **Local setup:**
  - Run `bash scripts/set-google-env.sh` to save the Google client ID and secret to `.env`.
  - `npm run dev` loads `.env`.
  - With no `DATABASE_URL`, only `ADMIN_EMAILS` can sign in, and sessions live in memory.
- **On AWS:**
  - The app reads `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` and `ADMIN_EMAILS` from the `srca-0203/app` secret at startup (`lib/secrets.js`).
  - Sessions are stored in the Postgres `session` table, so every app server shares them.
- **Field app sync:** signed-out API calls get `401` (never a redirect), so queued visits stay on the phone until the agent signs in again.
