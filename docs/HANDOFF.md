# Handoff: Solomon Rise & Care Association web system

**Prepared for:** Solomon Rise & Care Association (SRCA), Honiara, Solomon Islands
**Prepared by:** INTEX Fall 2026, team 02-03 (Jeremy, Daniel, Luke, Marshall)
**Date:** 3 December 2026
**Live site:** <https://solomonrise.2-03.is404.net/>
**Source code:** <https://github.com/lukeevans707/Solomonsolutions>

This document explains what we built, how it runs, how to look after it, and what is still unfinished. Anything we could not confirm is marked **Unknown** or **Needs SRCA decision** rather than guessed.

---

## 1. What the system is

One web application with three parts, built for SRCA's donors, staff and field officers.

| Part | Who uses it | Address | What it does |
|---|---|---|---|
| Public website | Donors, funders, partners, the public | `/`, `/stories`, `/impact`, `/impact-map`, `/get-involved`, `/privacy`, `/cookies` | Mission, three pillars (education, basic needs, job creation), published stories, impact results, a map of program areas, and an inquiry form |
| Staff portal | SRCA office staff | `/admin` (sign-in at `/staff/login`, linked in the footer) | Contacts (beneficiaries), donors and donations, inquiries inbox, story editor, website text and photo editing, photo library, staff access, audit log |
| Field app | Field officers in villages | `/field` | Installable phone app (PWA) that records visits and events offline and uploads them when there is signal |

Design priorities, set by the brief and SRCA's conditions:

- **Slow connections and low-cost Android phones.** Pages used in-country stay under 1 MB on first load. Photos are WebP. The field app loads no web fonts.
- **Accessibility (WCAG 2.2 AA).** Every public page available without sign-in scored 100 for accessibility in Lighthouse on desktop and mobile.
- **People approve everything the AI produces.** Nothing written by AI reaches anyone outside SRCA without a staff member approving it.

---

## 2. Architecture

*[Insert the team's data flow diagram (`srca-data-flow-diagram.png`) here when exporting to PDF.]*

### Application

- **Node.js 22 on AWS** (Node 20+ locally), **Express 4**, **EJS** page templates, **Knex** for database queries.
- One Express app (`server.js`) serves all three parts. Code layout:

| Folder | Contents |
|---|---|
| `routes/`, `views/` | Public site and staff portal pages |
| `field/` | The field app, kept self-contained (own router, pages, styles, service worker) so it could be deployed on its own later |
| `lib/` | Shared logic: database (`db.js`), sign-in (`auth.js`), audit log (`audit.js`), AI (`ai.js`), CRM, stories, photos, secrets |
| `db/` | `schema.sql`, numbered migrations, sample data |
| `infra/` | AWS CloudFormation template and backup/restore runbook |
| `public/` | Website and portal CSS, JavaScript and images |

### Outside services

| Service | What it is used for | Status |
|---|---|---|
| AWS Elastic Beanstalk (EC2 behind an Application Load Balancer) | Runs the app | Live |
| Amazon RDS PostgreSQL 17 | All data | Live |
| Amazon S3 | Uploaded photos (private, encrypted, versioned) | Live |
| AWS Secrets Manager | Database password and API keys | Live |
| AWS Certificate Manager | HTTPS certificate for the custom domain | Live |
| Amazon CloudWatch | Logs (kept 14 days), health, two database alarms | Live |
| Google sign-in (OAuth) | Staff and field officer sign-in | Live |
| Claude API (Anthropic) | Inquiry triage, reply drafts, story drafts | Built. Needs a real key in the app secret to run on production (see §9) |
| Leaflet + OpenStreetMap | Impact map | Live. Loaded from unpkg.com only when the map is opened |
| ALTCHA (self-hosted, `lib/captcha.js`) | Spam check on the inquiry form | Live. Runs on our own server, no outside account |
| Amazon SES | Email to staff about new inquiries | **Not turned on.** Code is ready (`lib/notify.js`); see §9 |

> Note: the app secret and the CloudFormation template still mention a Cloudflare Turnstile key. The code uses ALTCHA instead, so that key is not needed.

### Network (AWS, Sydney `ap-southeast-2`)

Sydney is the closest AWS region to Honiara. Everything is built by one template, `infra/srca-stack.yaml`, in a stack named `srca`.

| Piece | Setting |
|---|---|
| VPC | `10.20.0.0/16` (the brief forbids `10.10.0.0/16`) |
| Public subnets (2 Availability Zones) | `10.20.0.0/24`, `10.20.1.0/24`: load balancer and app servers |
| Private subnets (2 Availability Zones) | `10.20.10.0/24`, `10.20.11.0/24`: database only, no internet route |
| Security groups | Internet → load balancer (80/443) → app (80) → database (5432). No SSH; use AWS Session Manager |
| App servers | Elastic Beanstalk environment `srca-0203`, t3.micro, 1 instance, scales to 2 above 70% CPU, across two Availability Zones |
| Database | RDS PostgreSQL 17, db.t4g.micro, encrypted, not publicly reachable, daily backups kept 7 days |
| Domain | `solomonrise.2-03.is404.net`, HTTPS via ACM; HTTP redirects to HTTPS (`FORCE_HTTPS=true`) |

The app servers' IAM role can read only our two secrets, use only our S3 bucket, and send email through SES (least privilege).

---

## 3. Running it locally

Requirements: Node.js 20 or newer, npm. PostgreSQL is optional; without it, pages show a development note instead of data.

```bash
git clone https://github.com/lukeevans707/Solomonsolutions.git
cd Solomonsolutions
npm install
cp .env.example .env        # then fill in the values you need
npm run dev                 # http://localhost:3000, restarts on file changes
```

With a local database:

```bash
# in .env: DATABASE_URL=postgres://postgres:postgres@localhost:5432/srca
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f db/schema.sql
npm run db:migrate          # applies db/migrations in order
npm run sample:load         # optional made-up demo data; npm run sample:remove takes it out
```

Sign-in locally: run `bash scripts/set-google-env.sh` to save the Google client ID and secret to `.env`, put your email in `ADMIN_EMAILS`, and sign in once to create your admin account.

AI features switch themselves off when `ANTHROPIC_API_KEY` is empty, and everything still works by hand.

**Tests:** `node --test` runs the test files in `test/`, `lib/`, `routes/` and `views/`. Tests that need a database run only when `TEST_DATABASE_URL` is set. On 3 Dec 2026 on `main`: 106 passed, 17 skipped (no test database), 1 failed (`test/story-lifecycle.test.js` looks for a page template, `editor-story-publish.ejs`, that is no longer in the repo). There is no `npm test` script yet.

`/healthz` returns `ok` and is what the load balancer checks.

---

## 4. Deploying and database changes

### Normal deploys (automatic)

Merging a pull request into `main` deploys it. The GitHub Actions workflow `.github/workflows/deploy.yml`:

1. runs `npm ci` (the deploy fails if dependencies are broken),
2. zips the code (without `node_modules`, `.git`, `design/`),
3. signs in to AWS with a short-lived role (`AWS_DEPLOY_ROLE_ARN` repository secret; no stored AWS keys),
4. uploads the zip as a new Beanstalk application version and deploys it to `srca-0203`.

Beanstalk deploys with **rolling with additional batch**, so a new server starts before the old one stops and the site stays up.

### Database migrations (automatic after each deploy)

- Schema changes are SQL files in `db/migrations/`, run in filename order.
- After every deploy, `.platform/hooks/postdeploy/01_migrate.sh` runs `node db/migrate.js` on the app server. It connects the same way the app does, so nobody handles the database password and the database never has to be reachable from outside.
- Applied files are recorded in the `schema_migrations` table. Each file runs in its own transaction; if one fails it is rolled back and later files wait.
- A failed migration does **not** take the site down. It is logged in `eb-hooks.log` (streamed to CloudWatch). Field visits stay queued on phones until it is fixed.
- To add a change: create the next numbered `.sql` file, test it locally with `npm run db:migrate`, and merge. Never edit a migration that has already run.

### Rebuilding from nothing

`infra/README.md` has the full steps. In short: in the AWS console, switch to Sydney, create a CloudFormation stack from `infra/srca-stack.yaml` (about 15 minutes), deploy the code, fill in the app secret, then attach a certificate and domain with a stack update.

---

## 5. Secrets

**No password or API key is stored in the code repository.** `.env` is git-ignored; `.env.example` lists the variable names with empty values.

| Secret (Secrets Manager) | Holds | How it gets there |
|---|---|---|
| Database secret (`DB_SECRET_ARN`) | Database username and password | Generated by AWS when the stack is created. Nobody types or sees it |
| `srca-0203/app` (`APP_SECRET_ARN`) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `ANTHROPIC_API_KEY`, optional `ADMIN_EMAILS` | `SESSION_SECRET` is generated. Others are pasted in the console under Secrets Manager → `srca-0203/app` → Retrieve secret value → Edit |

The app receives only the two secret ARNs and reads the values at startup (`lib/secrets.js`). Placeholder values (`replace-me`) are ignored. **After changing a secret, restart the app** (Elastic Beanstalk → `srca-0203` → Actions → Restart app server(s)).

To rotate a key: create the new key at the provider (Google Cloud, Anthropic), paste it into the secret, restart, then revoke the old key.

---

## 6. Roles and access

Google proves who someone is. The `StaffAccount` table decides whether they get in and what they can do.

| Role | Can use |
|---|---|
| `admin` | Everything, including staff access, audit log, data export, marking inquiries replied or closed |
| `editor` | Staff portal; can create, edit and publish stories |
| `viewer` | Staff portal, read-only (form submissions are blocked) |
| `field` | Field app only, with a 30-day session for offline work |

- **Add or change someone:** an admin opens **Staff access** (`/admin/staff`), adds the person's email, name and role, or changes a role or turns access off. Nothing is deleted. The person then signs in with that Google account.
- **Safeguards:** there is always at least one active admin; admins can't change their own access; a role change or turned-off access signs the person out immediately; every change is logged.
- **First admin** on a fresh database: put the email in `ADMIN_EMAILS` in the app secret, sign in once, then remove it.
- **Field PIN:** each phone sets a PIN after sign-in. It is a screen lock, not encryption, so phones should not be shared between officers.

### Data rules SRCA should keep

- CRM records (contacts, donors) are never deleted; retire them with a status.
- Every story and photo records who gave consent and when. Children need a parent's or guardian's consent. Withdrawing consent removes the photo from the public site.
- The audit log (`/admin/audit`) records sign-ins, access changes, approvals, publishing, CRM edits and exports. The database refuses edits and deletes to it.
- **Before real data goes in, run `npm run sample:remove`** (on AWS, see the README "Sample data" section) to delete all made-up demo rows.

---

## 7. Maintenance

| Task | How often | How |
|---|---|---|
| Check the site is up | Weekly, or when alerted | Open the site and `/healthz`; Elastic Beanstalk health should be green |
| Review staff access | Monthly, and when someone leaves | `/admin/staff`; turn off anyone who no longer works with SRCA |
| Read the audit log | Monthly | `/admin/audit` |
| Check backups | Monthly | RDS → Automated backups. Restore steps are in `infra/RESTORE.md` (a restore test passed on 2 Dec 2026, about 6.5 minutes) |
| Check costs | Monthly | AWS Billing. A budget alert was set up (see §10) |
| Platform updates | When AWS offers them | Elastic Beanstalk → Managed updates. If a stack update fails on `SolutionStackName`, copy the current "Node.js 22" platform name into that parameter |
| Dependency updates | Every few months | `npm outdated`, update, run `node --test`, merge through a pull request |
| Field app changes | Every time a field file changes | Bump `VERSION` in `field/public/sw.js` so phones load the new version |
| Logs | When something breaks | CloudWatch log groups for the environment (kept 14 days) |

**Working on the code:** read `AGENTS.md` first. Never commit to `main`; use a `feature/…` or `fix/…` branch and a pull request.

---

## 8. Known gaps and future work

These are honest limits as of 3 Dec 2026. The README's "Behavioral requirements" table has the item-by-item evidence.

**Needs checking on real devices or production**

- Role permissions (admin, editor, viewer) need a check with real accounts of each role.
- Offline field visits, photo upload retries and guardian consent were checked in desktop Chrome at phone width, not yet on a signed-in Android phone in the Solomon Islands.
- Signed-in staff and field pages still need an accessibility audit (public pages scored 100).
- CRM lists and filters were checked with generated data; check again with real records.
- The AI features were tested with a fake Claude; the real API needs one live check.

**Not built yet**

- **Email.** SES is off, so staff are not emailed about new inquiries and approved AI replies must be copied and sent by hand.
- **Online donations.** The gift picker says online payments are unavailable.
- Inquiry auto-replies and some staff notifications.
- Field records are approved automatically on sync; duplicates from different officers are flagged for review, but a full approval screen and some version conflicts still need work.

**Infrastructure choices to revisit**

- **The database runs in one Availability Zone** (`MultiAZ: false`) to save money. The app servers and load balancer use two zones, and the database subnets already span two zones, so turning on Multi-AZ is a one-line change in the template (roughly doubles database cost).
- `DeletionProtection` on the database is `false`. **Set it to `true`** once SRCA owns the account and real data is in.
- There is no NAT gateway (saves about $32 a month); the database has no internet access, which is intended.

**Housekeeping**

- One failing test (see §3) and no `npm test` script.
- Remove the unused Turnstile key from the app secret and template text.

**Needs SRCA decision**

- Who the suggested owners for inquiries are (currently placeholder roles).
- The response time promised in the privacy policy.
- Who at SRCA will hold the admin role and the AWS account.

---

## 9. Turning on the remaining features

**AI (Claude):** put a real `ANTHROPIC_API_KEY` in the `srca-0203/app` secret and restart. Optional settings: `ANTHROPIC_MODEL`, `AI_DAILY_TRIAGE_LIMIT` (default 150), `AI_DAILY_REPLY_LIMIT` (100), `AI_DAILY_STORY_LIMIT` (30). Details and safeguards: `docs/ai-features.md`.

**Email (SES):**
1. Update the stack with `DomainName` set and `EnableSes` = `true`.
2. Add the three `SesDkim` CNAME records from the stack Outputs at the domain's DNS provider.
3. Request SES production access (new accounts can send only to verified addresses).
4. Set `SES_FROM_EMAIL` and `APP_BASE_URL` as environment properties and restart.

---

## 10. Cost and teardown

**Estimated running cost** (from `infra/README.md`, Sydney prices, before free tier): about **$60 a month**.

| Item | About |
|---|---|
| Load balancer | $20 |
| EC2 t3.micro × 1 | $10 |
| RDS db.t4g.micro + 20 GB | $16 |
| Public IPv4 addresses | $11 |
| Secrets Manager (2) | $1 |
| S3, SES, CloudWatch | under $2 |

**Actual spend so far:** **Unknown** in this document; read it from AWS Billing → Cost Explorer before presenting. A $20/month budget alert emails the team.

### Handing over to SRCA

The brief says SRCA should own the AWS account. To move it:

1. SRCA creates its own AWS account and deploys `infra/srca-stack.yaml` there (about 15 minutes).
2. Copy the data: `pg_dump` from our database, restore into theirs.
3. Copy photos: `aws s3 sync` from our bucket to theirs.
4. Create new Google OAuth and Anthropic keys in SRCA's own accounts and put them in the new app secret.
5. Point SRCA's domain at the new environment and attach a certificate.
6. Set database `DeletionProtection: true`.
7. Remove sample data, then add real staff through `/admin/staff`.

### Tearing down the class environment

Planned after presentations on Fri 4 Dec 2026, once data has been copied or is no longer needed.

1. Delete the `srca` CloudFormation stack. This removes the servers, load balancer, network and database.
2. **Two things are kept on purpose and keep costing a little until deleted by hand:**
   - the database's **final snapshot** (`DeletionPolicy: Snapshot`): delete it in RDS → Snapshots once it's no longer needed;
   - the **S3 uploads bucket** (`DeletionPolicy: Retain`, versioned): empty it, including old versions, then delete it.
3. Delete the Elastic Beanstalk application versions bucket contents if no longer needed.
4. Remove the DNS records for `solomonrise.2-03.is404.net` and the ACM certificate.
5. Revoke the Google OAuth client and the Anthropic key used for the class build.
6. Check Billing a few days later to confirm cost has dropped to zero.

---

## 11. Where to find more

| Topic | File |
|---|---|
| Project overview, feature status, sign-in, cookies, sample data | `README.md` |
| Rules for anyone changing the code (people and AI tools) | `AGENTS.md` |
| AWS build, environment variables, cost | `infra/README.md` |
| Backup and restore | `infra/RESTORE.md` |
| AI features and their safeguards | `docs/ai-features.md` |
| Brand (logo, colours, fonts) | `design/brand/README.md` |
| Database schema | `db/schema.sql` and `db/migrations/` |
