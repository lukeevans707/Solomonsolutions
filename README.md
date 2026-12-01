# Solomonsolutions

INTEX Fall 2026 project for Solomon Rise & Care Association (SRCA), team 02-03.

## Run it locally

```bash
npm install
npm run dev
```

Then open http://localhost:3000. (`npm start` runs without auto-reload. Set `PORT` to use another port.)

## Deploy to AWS

See [infra/README.md](infra/README.md). One CloudFormation template (`infra/srca-stack.yaml`) builds the VPC, load balancer, Elastic Beanstalk, RDS, Secrets Manager and S3 in Sydney (`ap-southeast-2`).

## What's here

One Express app (Node + EJS) serves three separate areas:

| Area | URL | Code |
|---|---|---|
| Public website (donors, partners) | `/`, `/about`, `/accountability`, `/impact-map`, `/get-involved` | `routes/public.js`, `views/public/` |
| Staff login (linked from the public site) | `/staff/login` | `routes/public.js` |
| Staff admin portal | `/admin/contacts`, `/admin/donors`, `/admin/editor` | `routes/admin.js`, `views/admin/` |
| Field agent app (separate module) | `/field/login`, `/field/contacts`, `/field/contacts/:id`, `/field/events/new` | `field/` |

- **The field app is self-contained** in `field/`, with its own router, views, CSS, script and web app manifest. Nothing on the website links to it. It loads no web fonts, to keep it light on slow mobile data.
- **Styles** follow `design/brand/README.md` (the taro leaf logo, flag colours, Montserrat headings with Atkinson Hyperlegible body text) and the layouts in `design/`.
- **Conventions** for the team and AI agents are in [AGENTS.md](AGENTS.md).

## Current state (not wired up yet)

- **No database yet.** `data/site-content.js` holds only figures SRCA has given us (kickoff deck) and the contact details from the design. Everything else is `null` or an empty list.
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

Search the code for `TODO(database)` and `TODO(auth)` to find each place to connect.
