# Solomon Rise & Care Association

INTEX Fall 2026, team 02-03. This project serves Solomon Rise & Care Association (SRCA) through a public website, a staff portal and a field agent app.

**Project status:** The site is deployed to AWS. Google sign-in, staff permissions and database-backed field visits are implemented. Use approved test data while end-to-end verification is in progress. See [Behavioral requirements](#behavioral-requirements) for what is ready and what still needs work.

## Requirements and local setup

Install Node.js 20 or newer and npm. A database is optional for local development; without one, public results show a development note.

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
| Public website (donors, partners) | `/`, `/stories`, `/impact`, `/get-involved` | `routes/public.js`, `views/public/` |
| Staff login (linked from the public site) | `/staff/login` | `routes/public.js` |
| Staff admin portal | `/admin/contacts`, `/admin/donors`, `/admin/inquiries`, `/admin/editor` | `routes/admin.js`, `views/admin/`, `lib/crm.js`, `lib/inquiries.js` |
| Field agent app (separate module) | `/field/login`, `/field/home`, `/field/events/new` (one form for every event type), `/field/sync` | `field/` |

- **The field app is self-contained** in `field/`, with its own router, views, CSS, script and web app manifest. Nothing on the website links to it. It loads no web fonts, to keep it light on slow mobile data.
- **Styles** follow `design/brand/README.md` (the taro leaf logo, flag colours and Montserrat headings), with Atkinson Hyperlegible body text when available and a system font fallback.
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

Administrators can use **Edit website** to stage text and photo changes across public pages, then publish them together with **Save changes**. Choose an outlined photo to browse the shared story and website photo library or upload a JPEG or WebP image up to 3 MB. Before a photo can be used, staff must record its description and public-use consent, including guardian consent for children. Withdrawing permission removes it from both stories and website positions. Website editing requires PostgreSQL; AWS photo storage requires `S3_BUCKET` and S3 read, write and delete permissions.

## Behavioral requirements

This checklist follows the team's [Trello backlog](https://trello.com/b/bxg0rxbb/intex-trello) and [Definition of Done](https://trello.com/c/he6fSgKr). **Complete** means we have evidence for the behavior listed. **Not complete** includes features that exist but still need an end-to-end check. Local checks are labeled below.

### Public site and deployment

| Requirement | Status | Evidence or remaining work |
| --- | --- | --- |
| Home page, mission, three pillars and impact numbers | Not complete | The home page presents the mission and three pillars and links to the impact page. |
| Privacy and inquiries | Complete | Visitors can send privacy requests through the inquiry form. |
| Get involved paths for volunteers, donors and partners | Complete | Each option links to the inquiry form. |
| Inquiry storage, spam protection and duplicate matching | Not complete | New inquiries contain a name, email and message, and staff read them at `/admin/inquiries`. If the database is down, the visitor's message stays on screen with an error instead of being lost. Spam protection, email auto-replies and matching inquiries to donors are still open. |
| Impact page | Complete | Results come from approved field checklists, comparing each family's first and latest visit ([lib/impact.js](lib/impact.js)); figures for fewer than 5 families are hidden. Money comes from donations and budgets ([lib/accountability.js](lib/accountability.js)). The gift picker shows that online payments are unavailable. |
| Cookie consent and preferences | Complete | Visitors can choose Essential only or Accept all and change that choice on the [cookie settings page](https://solomonrise.2-03.is404.net/cookies). |
| Responsive public site | Complete | The team accepted the mobile site check. The public menu was also checked at phone and desktop widths. |
| WCAG 2.2 AA and Lighthouse accessibility 90+ on every page | Not complete | All 10 live pages available without sign-in scored 100 on desktop and mobile. The 404 page received a manual keyboard check. Signed-in staff and field pages still need an audit. [Public keyboard fixes](https://github.com/lukeevans707/Solomonsolutions/pull/17). |
| Sydney deployment, DNS and HTTPS | Complete | GitHub Actions deploys to Elastic Beanstalk in Sydney. The [live site](https://solomonrise.2-03.is404.net/) served over HTTPS, and the [deployment for PR #17](https://github.com/lukeevans707/Solomonsolutions/actions/runs/46786802645) succeeded. |

### Staff portal and field app

| Requirement | Status | Evidence or remaining work |
| --- | --- | --- |
| Google sign-in for staff and field agents | Complete | The team accepted the Google sign-in card. Production Google sign-in reaches the app’s account access check. An existing admin can grant access to approved Google emails. See [Sign-in](#sign-in-google). |
| Admin, editor and viewer permissions | Not complete | Server-side permissions were merged in [PR #15](https://github.com/lukeevans707/Solomonsolutions/pull/15). Verify each role with an approved account. Story publishing also needs persistence. |
| Donor CRM, contact records and filters | Not complete | Contacts, donors and inquiries each have a list with search, filters, sorting and paging, summary tiles, and a detail page (see [lib/list.js](lib/list.js), [lib/crm.js](lib/crm.js), [lib/inquiries.js](lib/inquiries.js)). Contacts filter by field events and village; donors by type, country, giving, newsletter and follow-up; inquiries by status, interest and age. Staff can record gifts, and inquiries show a matching donor and an Add as donor shortcut. Admins see each record's change history. Checked locally with generated data; verify with real records and each role on production. |
| Field records review, approval and sync conflict handling | Not complete | Synced events are approved automatically. Staff resolve conflicting offline edits in the field conflicts queue. Verify with signed-in devices and the production database. |
| Admin-only CSV export, staff notifications and overdue flags | Complete | Admins can export the donor list (with the current filters) to CSV, and each export is written to the audit log. New inquiries still unanswered after 5 business days (Monday to Friday, public holidays not excluded) are flagged overdue. Staff notifications are built (see the next row) and wait on SES setup. |
| Story editing, drafts, publishing and version history | Not complete | The editor checks role permissions. Drafts and publishing do not save to PostgreSQL yet. |
| Installable field app and WASH and schooling checklists | Complete | The field app has a manifest and service worker. New visit has both checklists and saves the answers to PostgreSQL. The standard visit form card was accepted. |
| Offline visit save, sync and receipt confirmation | Not complete | In Chrome at phone width, a visit stayed queued after reload and synced once after simulated reconnection. The app showed an upload confirmation. Repeat on a signed-in phone. |
| GPS, notes and photos on a field visit | Not complete | The visit form captures coordinates and notes and has a photo upload endpoint. A signed-in phone run with an approved sample photo is still needed. |
| Photo, story and guardian consent on New visit | Not complete | The form and sync endpoint saved all three choices and the provider’s name in local PostgreSQL. A simulated offline browser run saved the record once on reconnect. A real phone check is pending. |
| Add event | Not complete | This separate form validates its input but does not save an event. Confirm with the team whether it is needed for the demo. |
| Resumable background photo uploads | Not complete | The field queue retries individual photo uploads. A real device check of background upload and retries is still needed. |
| Audit logging of sensitive actions | Not complete | Sign-ins (including refused ones), sign-outs, staff access changes, refused actions by signed-in staff, and field visit and photo uploads go to an append-only `AuditLog` table and the server log. The database refuses edits and deletes. Admins read it at `/admin/audit`. Checked locally with test sessions; Google sign-in and the production database still need a check. Contact, donor and inquiry changes are logged in the same transaction as the change; story edits will be logged once they save. See [lib/audit.js](lib/audit.js). |
| Daily backups and tested restore | Complete | The AWS template configures seven days of RDS backup retention. A restore test passed on 2 Dec 2026; see `infra/RESTORE.md`. |
| Staff email for new inquiries | Built, needs SES | When a new inquiry is saved, active admins get an email with its type and a link to it ([lib/notify.js](lib/notify.js)). It never includes the visitor's name, email or message, a failure never affects the visitor, and nothing is sent until `SES_FROM_EMAIL` is set. Needs SES enabled with a verified sender, and `ses:SendEmail` on the app role (already in the stack). Not tested against real SES. |
| AI inquiry triage, reply drafts and human review | Not complete | **Triage is built:** when someone submits the form, Claude suggests a type, pillar, spam likelihood, owner and summary ([lib/triage.js](lib/triage.js), [lib/ai.js](lib/ai.js)). Staff confirm or change it on the inquiry page; the AI's suggestion and the staff decision are stored separately. It runs after the visitor is thanked, never sends name or email, has a daily limit, and if it fails staff sort by hand. **Reply drafts are built too** ([lib/replies.js](lib/replies.js)): Claude drafts from SRCA's approved facts ([data/srca-facts.js](data/srca-facts.js)), staff edit and approve, and the approved text is locked and shown ready to copy (nothing is sent; SES isn't set up). Any link, email or number the AI adds that isn't in the facts or the visitor's message is flagged, and approving needs a tick. **Story drafts are built too** ([lib/story-assist.js](lib/story-assist.js)): an editor enters approved, non-identifying notes (emails, phones and links are refused; possible names need a tick), Claude suggests a headline, summary and story, the page flags numbers and names not in the notes, and publishing needs the editor to confirm they checked every fact. See [docs/ai-features.md](docs/ai-features.md) for the narration and practice questions. Needs a real key in the app secret to run on production. |
| Field reports per day metric for signed-in users | Not complete | The backlog calls for an in-app metric. Its display and counts still need verification. |

Search the code for `TODO(database)` and `TODO(auth)` to find remaining integration points. There is no lint script. Run the automated tests with `node --test test/*.test.js`; tests that need a database are skipped unless `TEST_DATABASE_URL` is set.

## Sample data

`db/seed/sample-data.sql` fills every table with made-up but realistic data for demos and IS 402: projects, field agents, families, field visits with GPS and checklists, donors, donations, 2025 and 2026 budgets, inquiries and stories. Each sample row is tagged, so it can be removed without touching real data.

**Locally:** run `npm run sample:load`. Use `npm run sample:remove` to take it out again.

**On AWS:** the database is private, so the load runs on the app server through CloudShell:

```bash
IID=$(aws ec2 describe-instances --region ap-southeast-2 --filters Name=tag:elasticbeanstalk:environment-name,Values=srca-0203 Name=instance-state-name,Values=running --query 'Reservations[0].Instances[0].InstanceId' --output text)
CID=$(aws ssm send-command --region ap-southeast-2 --instance-ids "$IID" --document-name AWS-RunShellScript --comment "sample data" --parameters 'commands=["/opt/elasticbeanstalk/bin/get-config environment > /tmp/srca-e.json","cd /var/app/current && node scripts/sample-data.js load --eb-env /tmp/srca-e.json","rm -f /tmp/srca-e.json"]' --query Command.CommandId --output text)
sleep 10; aws ssm get-command-invocation --region ap-southeast-2 --command-id "$CID" --instance-id "$IID" --query '[Status,StandardOutputContent,StandardErrorContent]' --output text
```

Replace `load` with `remove` to delete the sample data.

## Cookies (IS 403)

`lib/cookies.js`. On their first visit, public visitors see a consent banner: **Essential only** or **Accept all**. It works without JavaScript. The choice can be changed at `/cookies`, which is linked from the footer and the privacy policy.

| Cookie | Type | Purpose |
|---|---|---|
| `srca_consent` | Essential | Remembers the visitor's choice (6 months) |
| `srca.sid` | Essential | Staff/field sign-in session (only set when someone signs in) |
| `srca_prefs` | Optional | A cookie from an earlier version of the form; the current form does not use it. |

All three are `HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS. Choosing Essential only deletes `srca_prefs`.

## Sign-in (Google)

Staff and field agents sign in with Google (`lib/auth.js`). Google proves who someone is; the **`StaffAccount` table decides who gets in** and with which role:

| Role | Can use |
|---|---|
| `admin` | Everything |
| `editor` | Staff portal (`/admin`) |
| `viewer` | Staff portal, read-only (form posts are blocked) |
| `field` | Field app (`/field`), with a 30-day session for offline work |

The staff portal applies more specific permissions: admins can manage all areas (including moving inquiries through the pipeline statuses); editors can view contacts, donors and inquiries but can create, edit and publish stories; viewers can read all four areas. Publishing is allowed immediately, but story saving still needs the database integration.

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
