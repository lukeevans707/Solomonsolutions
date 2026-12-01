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

`PORT` changes the listening port. `FORCE_HTTPS=true` redirects HTTP to HTTPS behind the configured load balancer. Set `DATABASE_URL` in the environment for local PostgreSQL; see `.env.example`. The app does not load `.env` automatically. On AWS, the map reads the database credentials from `DB_SECRET_ARN` and uses the stack's `DB_HOST`, `DB_PORT` and `DB_NAME`. See [infra/README.md](infra/README.md). Never commit credentials or `.env` files.

The map expects the ERD's quoted PostgreSQL tables `"FieldEntry"` and `"Project"`, including `"FieldEntryLatitude"` and `"FieldEntryLongitude"`. If an existing database lacks those columns, update its schema before connecting the map. Existing `FieldEntryLocation` values must be reviewed and converted separately. The map reads only entries with `FieldEntryReviewStatus = 'approved'` and valid coordinates. It rounds coordinates before sending them to browsers. Rounded locations and 2 km circles do not guarantee anonymity or show exact project boundaries.

## Current state (not wired up yet)

- **Database:** the impact map can read approved field entries from PostgreSQL. Other data and forms remain unconnected. `data/site-content.js` holds SRCA-provided figures and design contact details.
- **Missing values never show as blank or "null".** Every value goes through `lib/display.js` (`text`, `number`, `money`, `date`, `list`, `initials`), which shows a placeholder or an empty-state message instead.
- **CRM tables and forms** (Contacts, Donors) have a placeholder instead of column headings until the ERD is final. Records can be added and edited; there is no delete route on purpose.
- **Login:**
  - Staff and field sign-in buttons go straight to `/admin/contacts` and `/field/contacts`.
  - Google OAuth is still a TODO.
- **Forms:**
  - The inquiry form and field event form validate on the server but don't save anything yet.
  - The Editor (success stories) doesn't save either.
  - Each of these shows a "Development note" so no one thinks data was stored.
- **Photo uploads** are disabled until S3 is connected.
- **Field offline support** is not implemented: the manifest alone does not provide a service worker or an IndexedDB sync queue.
- **Contact page** offers SRCA's supplied email and office address. It does not collect or store messages.
- **Automated tests:** no test or lint script is currently defined in `package.json`.

Search the code for `TODO(database)` and `TODO(auth)` to find each place to connect.
