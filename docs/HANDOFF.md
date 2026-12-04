# SRCA system handoff

**For:** Solomon Rise & Care Association (SRCA), Honiara, Solomon Islands
**From:** INTEX Fall 2026, team 02-03 (Jeremy, Daniel, Luke, Marshall)
**Date:** 3 December 2026
**Live site:** <https://solomonrise.2-03.is404.net/>
**Code:** <https://github.com/lukeevans707/Solomonsolutions>

This document explains what we built for SRCA, how it runs, how to keep it running, and what is still unfinished. Where we could not confirm something, it says **Unverified** or **Decision needed**.

---

## 1. What the system is

One web application with three parts:

| Part | Who uses it | Address | What it does |
|---|---|---|---|
| Public website | Donors, funders, partners, the public | `/`, `/about/<pillar>`, `/stories`, `/impact`, `/impact-map`, `/get-involved`, `/privacy`, `/cookies` | Explains SRCA's mission and three pillars (education, basic needs, job creation), shows results and stories, and takes inquiries through a contact form. |
| Staff portal | SRCA office staff | `/admin` (sign in from the "Staff login" link in the footer) | Contacts (beneficiaries), donors and gifts, inquiries inbox, stories, website text and photo editing, photo library with consent, staff access, audit log. |
| Field app | SRCA field officers | `/field` | An installable phone app (PWA) for recording visits and events with checklists, GPS, notes and photos. It works with no signal and uploads when the phone is back online. |

Design limits we built for: pages under 1 MB on first load, usable on a low-cost Android phone on slow 3G, and WCAG 2.2 AA accessibility.

---

## 2. Architecture

```
 Visitors / staff / field phones
            │ HTTPS
            ▼
 Application Load Balancer (2 availability zones, HTTPS certificate from ACM)
            │
            ▼
 Elastic Beanstalk: Node.js app (Express + EJS), 1–2 EC2 servers in public subnets
     │                 │                      │
     ▼                 ▼                      ▼
 RDS PostgreSQL 17   S3 bucket (photos)    Secrets Manager (DB password, API keys)
 (private subnets,
  no internet route)
```

All AWS resources are defined in one CloudFormation template, [`infra/srca-stack.yaml`](../infra/srca-stack.yaml), stack name `srca`, in **Asia Pacific (Sydney), `ap-southeast-2`**, the AWS region closest to Honiara. See [`infra/README.md`](../infra/README.md) for every resource and why it is set up that way.

| Piece | Technology | Notes |
|---|---|---|
| Web server | Node.js (22 on AWS, 20+ locally), Express 4, EJS templates | One app, `server.js`, serves all three parts. |
| Database access | Knex + `pg` | Shared connection in `lib/db.js`. |
| Database | Amazon RDS PostgreSQL 17, `db.t4g.micro`, encrypted | Single availability zone. Daily backups kept 7 days. |
| Hosting | AWS Elastic Beanstalk, `t3.micro`, 1 server, scales to 2 above 70% CPU | Rolling deploys start the new server before stopping the old one. |
| Network | VPC `10.20.0.0/16` (the brief forbids `10.10.0.0/16`) | Public subnets `10.20.0.0/24`, `10.20.1.0/24`; private DB subnets `10.20.10.0/24`, `10.20.11.0/24`. No NAT gateway. No SSH; use Session Manager. |
| Photo storage | Amazon S3 | Private, encrypted, versioned. Kept even if the stack is deleted. |
| Secrets | AWS Secrets Manager: `srca-0203/app` (API keys, session secret) and the generated DB secret | The app receives only the secret ARNs. |
| Domain and HTTPS | `solomonrise.2-03.is404.net` with an ACM certificate | This domain belongs to the BYU course. See section 8. |
| Sign-in | Google OAuth (`google-auth-library`) | `StaffAccount` decides access. Google owns 2-Step Verification; `lib/mfa.js` checks Google's optional `amr` claim. `STAFF_MFA` defaults to `record`; `require` refuses admin/editor/viewer unless Google confirms MFA, including when Google omits the claim. Field-only accounts are exempt. Google may omit `amr` until the project is published, verified, and Authentication strength claims are enabled. Enable `require` only after every admin shows confirmed in the audit log; otherwise all staff, including admins, can be locked out. |
| AI | Claude API (`@anthropic-ai/sdk`) through `lib/ai.js` only | Inquiry triage, reply drafts, story drafts. A person approves everything. |
| Spam protection | ALTCHA proof-of-work challenge (`lib/captcha.js`), self-hosted | The app secret still has a `TURNSTILE_SECRET_KEY` field from the original plan; the current code does not use Cloudflare Turnstile. |
| Map | Leaflet + OpenStreetMap tiles on `/impact-map` | No API key needed. |
| Email | Amazon SES (`lib/notify.js`, `lib/outreach.js`) | **On.** From `srcaadmin@gmail.com`: admins are emailed about each new inquiry and again if it is still New after 7 days; the visitor gets a confirmation; a weekly newsletter goes out Mondays 9 AM Utah time (sent automatically; unsubscribe link in each issue). The account is in the SES sandbox, so only verified addresses receive mail. |
| Monitoring | CloudWatch logs (14 days), enhanced health, two RDS alarms (CPU, storage) | Alerts go to the `AlertEmail` stack parameter. |

---

## 3. Running it on a computer

Requirements: Node.js 20 or newer, npm, and (optional) PostgreSQL.

```bash
git clone https://github.com/lukeevans707/Solomonsolutions
cd Solomonsolutions
npm install
cp .env.example .env        # then fill in values; .env is never committed
npm run db:migrate          # only if DATABASE_URL is set
npm run dev                 # http://localhost:3000
```

- Without a database the site still runs; pages that need data show a development note.
- `bash scripts/set-google-env.sh` saves Google sign-in keys to `.env` without showing the secret on screen.
- Put your own email in `ADMIN_EMAILS` to sign in as the first admin locally.
- Leave `ANTHROPIC_API_KEY` empty and the AI features switch themselves off.
- **Sample data:** `npm run sample:load` fills the database with made-up, tagged rows for demos; `npm run sample:remove` deletes exactly those rows. **Run `sample:remove` on production before SRCA enters real data.**
- **Tests/build:** there is no `npm test` script. Run focused tests with `node --test path/to/test.js`; PostgreSQL tests skip unless `TEST_DATABASE_URL` points at a throwaway database. Build the optional beneficiary date-picker bundle with `npm run build:beneficiary-date-picker`.

---

## 4. Deploying changes

1. Make changes on a branch (`feature/...`, `fix/...`), never directly on `main`.
2. Open a pull request on GitHub and merge it.
3. Merging to `main` runs [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml). It builds a zip and deploys it to the Beanstalk environment `srca-0203` (application `srca-0203-app`). It signs in to AWS with a role (`AWS_DEPLOY_ROLE_ARN` repository secret), so no AWS keys are stored in GitHub.
4. Check the site, and `/healthz` should return `ok`.

Manual fallback: `git archive -o srca-app.zip HEAD`, then **Elastic Beanstalk > srca-0203 > Upload and deploy**.

### Database changes (migrations)

- Each schema change is a numbered SQL file in `db/migrations/`.
- After every deploy, `.platform/hooks/postdeploy/01_migrate.sh` runs `db/migrate.js` on the server. It applies any file not yet recorded in the `schema_migrations` table, each in its own transaction, with a lock so two servers never migrate at once.
- If a migration fails, it is rolled back and logged (`eb-hooks.log`, streamed to CloudWatch), but the site stays up. Fix the SQL and deploy again.
- The database password is never handled by a person; the migration connects the same way the app does.

---

## 5. Secrets and configuration

- **Nothing secret is in the repository.** `.env` is git-ignored; `.env.example` lists the variable names only.
- On AWS, the app reads at startup (`lib/secrets.js`):
  - **DB secret** (generated by AWS): `username`, `password`, `host`, `port`, `dbname`.
  - **`srca-0203/app`**: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` (generated), `ANTHROPIC_API_KEY`, `ADMIN_EMAILS` (optional), `TURNSTILE_SECRET_KEY` (unused).
- To change a key: **Secrets Manager > `srca-0203/app` > Retrieve secret value > Edit**, then restart the Beanstalk environment.
- The app servers' IAM role can read only these two secrets, use only the uploads bucket, and send email through SES (least privilege).
- Other environment properties set by the template: `NODE_ENV`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_SECRET_ARN`, `APP_SECRET_ARN`, `S3_BUCKET`, `AWS_REGION`, `FORCE_HTTPS`, `MAIL_FROM_DOMAIN`, `SES_FROM_EMAIL`, `APP_BASE_URL`.

---

## 6. Users and roles

Everyone signs in with a Google account. Google proves who the person is; SRCA's `StaffAccount` table decides whether they get in.

| Role | Can use |
|---|---|
| `admin` | All staff-portal permissions, including Staff access, audit, exports, website editing, donor-correction approval, and field duplicate/conflict review |
| `editor` | Manage contacts, donors, inquiries, and stories; request donor corrections. No admin-only approvals, exports, audit, staff access, website editing, or field-conflict review |
| `viewer` | Read contacts, donors, inquiries, and stories; form posts are blocked |
| `field` | Field app only, with a 30-day session for offline work; admin also passes the field-area check |

- **Add or change a person:** an admin opens **Staff access** (`/admin/staff`), enters email, name and role. Access can be turned off but is never deleted.
- **Safeguards:** at least one active admin must always exist; admins can't change their own access; a role change signs that person out immediately.
- **First admin on a new install:** put the email in `ADMIN_EMAILS`, sign in once, then remove it.
- **Field PIN:** each field phone sets a local screen-lock PIN after Google sign-in. It is not encryption or server authentication; browser-profile data remains accessible to someone with that profile. Reset requires same-account Google sign-in.
Field events and photo blobs stay in the browser's offline queue until sync is confirmed. Client IDs make retries idempotent. Stale edits and likely duplicate events are preserved for admin review at `/admin/field-conflicts`; ordinary synced events are auto-approved. Do not clear browser storage or switch profiles while uploads remain queued.

Beneficiary birth dates use MUI X with the native date input as a no-JavaScript fallback. Build the committed bundle with `npm run build:beneficiary-date-picker`.

In the staff portal, beneficiary, donor, inquiry, audit and staff searches share `public/js/beneficiary-search.js`: typed search waits 300 ms; filter changes submit automatically. The admin navigation stays on one row and scrolls horizontally on narrow screens.

Admins can open **Edit website** and edit homepage pillar names, fact labels, summaries and bullet points, as well as approved copy and image slots. **Save changes** clears saved edits before reload; genuine unsaved changes still trigger a leave warning. `/site-history` works like a document's version history: pick a version on the right to see the site as it was then, with its changes highlighted, and restore it (saved as a new version).

Use **Sign out** in the staff account menu to return to `/`. Field sign-out remains `/field/login`. The logout route is `POST /auth/logout` in `lib/auth.js`.

---

## 7. Keeping it running (maintenance)

| Task | How often | How |
|---|---|---|
| Check the site is up | Weekly | Open the site and `/healthz`; check alert emails. |
| Review who has access | Monthly, and when staff leave | `/admin/staff`; turn off anyone who has left. |
| Review the audit log | Monthly | `/admin/audit` shows sign-ins, access changes, approvals, exports and publications. It cannot be edited or deleted. |
| Withdraw consent | When asked | Withdraw a photo or story in the staff portal to stop public use. Withdrawing a photo does not delete its stored file or field-record evidence. Photos of children need guardian consent. Separately, confirmed `/admin/photos/:id/archive` removes a photo from the library, picker, and public use while retaining files, consent, and field evidence. |
| Backups | Automatic, daily, kept 7 days | Restore steps and a tested restore (2 Dec 2026) are in [`infra/RESTORE.md`](../infra/RESTORE.md). A restore always creates a new database. |
| Update the Node.js platform | When AWS releases a patch | Update `SolutionStackName` in the stack. |
| Update npm packages | Every few months | `npm outdated`, update on a branch, test, merge. |
| AI usage | Monthly | Check the Anthropic bill. Triage stops after `AI_DAILY_TRIAGE_LIMIT` attempts a day (default 150). The model is set by `ANTHROPIC_MODEL`. |

Rules the code follows, which future developers should keep (full list in [`AGENTS.md`](../AGENTS.md)):

- CRM records are never deleted; they are retired with a status.
- A person approves every AI output before anyone outside SRCA sees it. Beneficiary personal information is never sent to the AI.
- Hard-coded text uses only real SRCA facts; everything else comes from the database.
- Bump `VERSION` in `field/public/sw.js` whenever a field app file changes, so phones pick it up.

---

## 8. Known gaps and future work

From the README's requirements table and the code's `TODO(database)` / `TODO(auth)` tags. "Built" means the code exists; "needs checking" means it hasn't been tested end to end on production.

| Area | Status |
|---|---|
| Email (SES) | **Staff alerts on, in the SES sandbox.** New-inquiry alerts go to admins from `srcaadmin@gmail.com`; each recipient must be a verified SES address. Approved replies to visitors are still copied and sent by hand. For real use: verify SRCA's own domain (add the DKIM records), request SES production access, and point `SesFromEmail` at an address on that domain. |
| Role permissions | Built; each role still needs checking with a real account. |
| Field app on real phones | Offline save, sync, photo upload with consent and GPS were tested in a desktop browser at phone width; they need a test on a signed-in Android phone in the field. |
| Field record review | Ordinary synced events are auto-approved; stale edits and candidate duplicates are preserved for admin review at `/admin/field-conflicts`. Verify sync and review on a signed-in phone before operational use. |
| Story version history | Drafts and publishing work; full version history needs checking. |
| Staff notifications and overdue flags | Overdue flag, new-inquiry emails and a one-time 7-day reminder to admins are built and on. |
| Accessibility | All public pages scored 100 on Lighthouse; signed-in staff and field pages still need an audit. |
| Online donations | Not built. The gift picker says online payments are unavailable. |
| Privacy promise | The privacy page proposes a 30-day reply to privacy requests. **Decision needed:** SRCA must confirm it can meet that. |
| Spam / duplicate inquiries | ALTCHA challenge is in place; matching inquiries to existing donors is partly built. |
| Database availability | Single-AZ RDS to save cost. For higher availability, set `MultiAZ: true` in the template (roughly doubles database cost). |
| Deletion protection | **Turn on `DeletionProtection` for the database before real data goes in.** |

---

## 9. Moving it to SRCA's own AWS account and domain

The system currently runs in the team's BYU course AWS account under a course domain. Neither belongs to SRCA, so both must move. The full, tested step-by-step guide, with an architecture diagram and the list of manual steps, is [`AWS-INFRASTRUCTURE.md`](AWS-INFRASTRUCTURE.md); the summary is:

1. SRCA creates its own AWS account (and turns on MFA for the root user).
2. In the Sydney region, deploy `infra/srca-stack.yaml` as a new stack (about 15 minutes; steps in `infra/README.md`).
3. Copy the data: `pg_dump` the current database into the new RDS instance, and `aws s3 sync` the photo bucket.
4. Register SRCA's own domain, request an ACM certificate, point DNS at the new load balancer, and update the stack with `CertificateArn` and `DomainName`.
5. Create SRCA's own Google OAuth client and Anthropic API key, and put them in the new `srca-0203/app` secret. Add the new address as an allowed Google redirect.
6. Point the GitHub deploy workflow at the new account (new `AWS_DEPLOY_ROLE_ARN`), or move the repository to an SRCA GitHub account.
7. Run `npm run sample:remove`, add real admins, then remove `ADMIN_EMAILS`.

---

## 10. Cost and teardown

**Estimated monthly cost** (Sydney, running all month, before free tier; from `infra/README.md`):

| Item | About |
|---|---|
| Load balancer | $20 |
| EC2 `t3.micro` × 1 | $10 |
| RDS `db.t4g.micro` + 20 GB | $16 |
| Public IPv4 addresses | $11 |
| Secrets Manager (2 secrets) | $1 |
| S3, SES, CloudWatch | under $2 |
| **Total** | **about $60 a month**, plus Claude API usage |

These are estimates. **Unverified:** actual billed cost to date; check **Billing > Cost Explorer** in the AWS account. Budget alerts are set at $20 a month.

**Other running costs** (outside the AWS bill):

| Item | About | Notes |
|---|---|---|
| Claude API (AI triage, reply drafts, story drafts) | Usage based | The default model is `claude-opus-5-5`, listed at $4 per million input tokens and $20 per million output tokens (checked December 2026; Anthropic can change this). The app caps AI calls per day (150 triage, 100 replies, 30 stories), so spend has a ceiling. Assuming about 3,000 input and 1,000 output tokens per call, a day at every cap is roughly $9 and a normal day is far less. **Unverified:** real usage; check the Anthropic Console. |
| Domain name | About $10 to $20 a year | Class uses a subdomain of `is404.net`. SRCA needs its own domain (see section 9). |
| Google sign-in (OAuth) | Free | Needs an SRCA-owned Google Cloud project. |
| ALTCHA spam check | Free | Runs in our own server code, with no vendor account. |
| Maps (Leaflet, OpenStreetMap tiles) | Free | Light use is fine under the OSM tile policy. Heavy traffic would need a paid tile provider. |
| Staff time | Not priced | Someone must apply updates, review the AI outputs and manage staff accounts. |

Leaving `ANTHROPIC_API_KEY` as the placeholder value (if SRCA wants no AI spend) turns the AI features off and leaves the rest of the system working. See [`ai-features.md`](ai-features.md).

**Teardown of the class deployment** (planned after presentations on Fri 4 Dec 2026):

1. Copy anything SRCA wants to keep (`pg_dump`, `aws s3 sync`).
2. Delete the `srca` CloudFormation stack. RDS leaves a final snapshot, and the S3 bucket is kept on purpose.
3. Delete the final snapshot and empty and delete the bucket once the data is safe elsewhere; otherwise they keep costing a little each month.
4. Delete the ACM certificate and the DNS record for `solomonrise.2-03.is404.net`.

---

## 11. Build versus buy

We built the CRM, content management and email on our own code rather than buying a product for each. This section records why, so SRCA can revisit it.

| Need | What we built | Off-the-shelf options | Why we built |
|---|---|---|---|
| Donor and supporter CRM | Custom (supporters, inquiries, pipeline board, consent records) | Salesforce (nonprofit program), HubSpot free CRM | One database holds donors, beneficiaries, field data and the public site, so there is no sync between tools. Consent and data rules in `AGENTS.md` are enforced in our own code. |
| Website content | Editable site text and stories in our admin | WordPress or a site builder | Same single login, audit log and role model as the rest of the system. |
| Email and newsletter | Amazon SES with our own templates | Mailchimp and similar | SES is already in the AWS account and costs very little at SRCA's volume. |
| Field data capture | Offline-capable web app for field staff | Generic form tools | Needs to work with poor connectivity and tie records to cases. |

**What buying would give SRCA:** vendor support, a mature interface, and no one to maintain the code. **What it would cost:** licence fees or free-tier limits, an integration between tools, and consent and audit rules we could not control. **Unverified:** current nonprofit discounts and free-tier limits for Salesforce, HubSpot and Mailchimp change often, so confirm them with each vendor before deciding.

**Our recommendation:** keep the custom system while SRCA has someone who can maintain it. If that person leaves, moving the CRM and email to a nonprofit-priced product is the first thing to consider. The database export in section 10 makes that move possible.

**Decision needed (SRCA):** who owns maintenance after handoff.

---

## 12. Threat model

Who might try to harm the system or the people in it, how, and what stops them. This is a short model for a small system, not a full security audit. **Unverified** marks things we did not test.

**What we protect, most sensitive first:** (1) personal details of families SRCA serves, including children and photos; (2) donor and inquiry contact details; (3) staff accounts and admin powers; (4) the accuracy of public results; (5) uptime of the public site.

**Who we worry about:** random internet bots and spammers; someone guessing or stealing a staff login; a staff member or field agent doing more than their role allows (by mistake or on purpose); a lost or stolen field phone; and a mistake that puts private data on the public site or into an AI service.

| Threat | What reduces it | What is left |
|---|---|---|
| Spam or flooding of the inquiry form | ALTCHA proof-of-work check saved in the same database transaction as the message (`lib/captcha.js`); rate limits on the form, challenge, sign-in and sign-up (`express-rate-limit`); duplicate matching by email | A determined attacker with many addresses can still get through. Staff review every inquiry. |
| Guessing or stealing staff passwords | Staff sign in with Google (SRCA's own sign-in and any 2-step rules apply); only emails in `StaffAccount` get in; password sign-in is rate limited, for testing and grading only | Google reporting of 2-step use is **not confirmed** for every admin; `STAFF_MFA` is off until the audit log shows it is. Remove the password accounts after grading. |
| Stolen session | Session cookie is `httpOnly`, `secure` on HTTPS and `sameSite=lax`; HTTPS only, with HSTS; role changes sign the person out | A stolen unlocked laptop or phone is still a risk. Staff must sign out on shared computers. |
| Staff doing more than their role allows | Roles (admin, editor, viewer, field) checked on the server for every area; viewers cannot post; admins cannot change their own access; the last admin cannot be removed | Roles were tested in code and locally; each still needs a check with a real account. |
| Hiding what someone did | Append-only `AuditLog` table (the database refuses edits and deletes) records sign-ins, access changes, refused actions, field events, photo uploads, exports and story publishing | Only admins read it; nobody is assigned to review it regularly. |
| Private data on the public site | Stories and photos publish only with recorded consent (who and when); a child needs a guardian's consent; withdrawing consent removes the item from the public site immediately; impact figures for fewer than 5 families are hidden; map locations are rounded | Staff must record consent honestly. The system cannot check that. |
| Private data sent to the AI service | Server-side calls only; no beneficiary details or unconsented photos are sent; nothing the AI writes is sent without a person approving it; daily call limits; an AI outage never blocks a visitor (`docs/ai-features.md`) | Inquiry messages from donors do go to the AI service. The privacy page says so. |
| Lost or stolen field phone | A local screen-lock PIN; field sessions can be turned off by an admin | The PIN is not encryption. Unsent events and photos on the phone can be read by someone with access to the browser profile. |
| Database or server attack from outside | The database accepts connections only from the app servers, and the app servers only from the load balancer (security groups); database storage is encrypted; secrets live in Secrets Manager and are never in the repository; the app role is least privilege | **Turn on database deletion protection before real data goes in.** Single-AZ database (see section 8). |
| Data loss | Daily RDS backups kept 7 days; restore tested on 2 Dec 2026 (`infra/RESTORE.md`) | Backups are in the same account and Region. |
| Dangerous web content (script injection) | Templates escape output by default; forms are validated on the server; uploaded images are checked and re-served by us, not trusted by file name | **Unverified:** the app sets no site-wide Content-Security-Policy header (we only found one on the photo picker). Adding one is a sensible next step. |
| Outside services | Maps load only when the visitor asks and the page says which providers see their IP address | The map libraries come from a public CDN. |

**Decision needed (SRCA):** who reviews the audit log, who may approve new staff accounts, and who removes access when someone leaves.

---

## 13. Where to find more

| Topic | File |
|---|---|
| Project overview and requirement status | [`README.md`](../README.md) |
| Coding conventions, data and consent rules | [`AGENTS.md`](../AGENTS.md) |
| AWS architecture diagram, inventory, rebuild in a new account | [`AWS-INFRASTRUCTURE.md`](AWS-INFRASTRUCTURE.md) |
| AWS resources, deploy steps, cost | [`infra/README.md`](../infra/README.md) |
| Backup and restore | [`infra/RESTORE.md`](../infra/RESTORE.md) |
| AI features and safeguards | [`docs/ai-features.md`](ai-features.md) |
| Brand (logo, colours, type) | [`design/brand/README.md`](../design/brand/README.md) |
| Database schema | [`db/schema.sql`](../db/schema.sql), [`db/migrations/`](../db/migrations/) |
