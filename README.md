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

The staff site's top bar has Home plus three grouped sections with a left sidebar (`lib/admin-nav.js`): **People** (Beneficiaries, Inquiries board, Donors, and Partners for admins and editors), **Site Editor** (Website, Stories, Version history, Photos, Businesses) and **Admin** (Field approval, Field events and Business reports for admins and editors; Staff access and Audit log for admins). Site Editor is for admins only. **Pillar figures:** each pillar on the home page shows a number taken straight from approved field reports ([lib/pillar-metrics.js](lib/pillar-metrics.js)): Education counts families whose latest family check says the children are going to school; Basic needs counts families whose latest check says yes to water, home and food; Job creation adds up approved revenue from the businesses. The words after each number are editable. The weekly newsletter still sends on its own schedule ([lib/outreach.js](lib/outreach.js)); it no longer has an admin page. The logo returns to the public site. **People > Inquiries** is a board with one column per stage (Uncontacted, Contacted, Call scheduled, Nurture, Contract signed, Not interested); drag a card or use its Stage menu to move it. A card opens the inquiry's message and contact details, an **Add contact** form for logging calls and emails, and the contact history. There is no separate inquiry page: old links to `/admin/inquiries/:id` (such as in staff emails) open that card on the board. Moving a card to Contract signed puts it up for review, and an editor or admin converts it into a donor record (an existing donor with the same email is linked instead). A converted inquiry leaves the board and opens as the donor record. **People > Donors** is a plain list with one-row filters; **Remove donor** on the edit page hides a donor from the list while their gifts stay on record. **Delete** (admins only) on a beneficiary's or donor's page, or at the bottom of an inquiry card, permanently deletes that person after a confirmation popup ([lib/people-delete.js](lib/people-delete.js)). Their own records go with them (a donor's gifts and notes; an inquiry's contact history, notes and reply drafts); field reports stay, without the person's name on them. The audit log records the id and what was deleted, never the name. Notes and approved replies still can't be edited or deleted any other way: the database allows it only inside an admin's delete (migration 035). New field reports arrive as `pending`; an editor or admin approves or rejects each one on **Admin > Field approval**, and only approved reports count on the Impact page and feed the photo library. Rejected reports are kept. **Beneficiaries and donors:** click a row to open that person; their page has **Back**, **Delete** (admins) and **Edit**. Each field event on a beneficiary's page opens a view-only window with all its details, checklist and (for admins) photos. **Site Editor > Version history** works like a document's version history: the versions (one per save from the website editor) are listed on the right, the website in the middle shows the page as it was after the chosen version with that version's changes highlighted (hover a highlight to see the text from before), and **Restore this version** makes the website text match it, saved as a new version so it can be undone. Photo slot choices are not versioned. **Site Editor > Photos** shows the library; **Upload photo** opens a popup with three answers (people in image, consent provided, who gave consent), and a photo with no people, or with consent and a name, can be used right away. Website photos, business photos and story photos are all chosen the same way: **Select photo** opens a popup of the library, you pick one photo and press **Save**, and **Upload photo** at the top of the popup opens the same upload popup. Every photo in the library was marked as consented on 2026-12-03 (migration 033; archived photos stay archived). **People > Partners** (admins and editors) is a short list of partner organizations (name, what they do, website, contact person and email); a row opens its edit popup with Save and Delete. The name, description and website appear in the Partners section of the home page; the contact details stay private. The home page also has an **Our history** section (three founding events) and SRCA's legal status as its last line; all of that text is editable on Site Editor > Website. Rows and cards across the site open when clicked, instead of using underlined link text.

**Businesses** ([lib/businesses.js](lib/businesses.js)). SRCA's businesses start with the three pilots from the plan: the café and shave ice shop, farming and gardens, and the HER Project (added by migration 032). **Site Editor > Businesses** (admins) has two lists: **Shown on the website** (in the order they appear) and **Not shown**. Drag a business by the ☰ handle on the left of its row to reorder it or move it between the lists (with a keyboard: focus the handle, then the up and down arrows); each change saves straight away. **Site Editor > Stories** works the same way ([public/js/sort-order.js](public/js/sort-order.js)): moving a story into Shown publishes it and moving it out unpublishes it. A draft can be shown only once its consent details are complete, and a story whose consent was withdrawn stays hidden (migration 037). A row opens the business to edit its title, description and photo (chosen from the photo library). Klin Koko was added hidden (migration 035) and needs a description before it is shown. Visible businesses appear as small blocks under the Job creation pillar on the About page, with revenue to date and employee count from approved reports, in the order set on the Businesses page. The field app has a **Businesses** tab (no images, to save mobile data). A business's page has **Record labor day** (date, employees, total hours, hourly wage, revenue and itemized expenses by type) above a running list of days with their status, and **View monthly revenue**, which lists the current and past 11 months. Each month opens an income statement: revenue, wages (hours × wage), expenses by type, and net income. Rejected days are left out, and pending days are flagged. Every labor day arrives as `pending` on **Admin > Business reports**, which works like Field approval. Amounts are in Solomon Islands dollars (SBD). The business pages need signal: they are not cached for offline use.

Administrators can use **Site Editor > Website** to stage text and photo changes across public pages, then publish them together with **Save changes**. Choose an outlined photo to browse the shared story and website photo library or upload a JPEG or WebP image up to 3 MB. Before a photo can be used, staff must record its description and public-use consent, including guardian consent for children. Withdrawing permission removes it from both stories and website positions. Website editing requires PostgreSQL; AWS photo storage requires `S3_BUCKET` and S3 read, write and delete permissions.

## Behavioral requirements

This checklist follows the team's [Trello backlog](https://trello.com/b/bxg0rxbb/intex-trello) and [Definition of Done](https://trello.com/c/he6fSgKr). **Complete** means we have evidence for the behavior listed. **Built, check pending** means the feature exists and works in local tests, but still needs a check on a real phone, a signed-in production account or a screen reader, as stated in its row. Local checks are labeled below.

### Public site and deployment

| Requirement | Status | Evidence or remaining work |
| --- | --- | --- |
| Home page, mission, three pillars and impact numbers | Complete | The home page presents the mission and three pillars and links to the impact page. |
| Privacy and inquiries | Complete | Visitors can send privacy requests through the inquiry form. |
| Get involved paths for donors, universities and businesses | Complete | `/get-involved` shows one card each for **Donor or funder**, **University** and **Business**. A card opens a short popup describing that path; its button reveals the inquiry form underneath with the matching type already selected. The form stays hidden until a path is chosen, and links with `?type=` open it directly. Volunteers and anyone else choose **Other** in the form's type list. Extra fields appear by type: giving range for donors, university and program for universities, organization and role for businesses. The path taken is saved with the inquiry as its source page ([views/public/get-involved.ejs](views/public/get-involved.ejs), [public/js/involved-popup.js](public/js/involved-popup.js), [public/js/interest-fields.js](public/js/interest-fields.js)). |
| Inquiry storage, spam protection and duplicate matching | Built, check pending | New inquiries contain the type, name, email, country, message and consent, plus the type-specific fields above and an optional newsletter opt-in, and staff read them at `/admin/inquiries`. If the database is down, the visitor's message stays on screen with an error instead of being lost. Spam protection uses [ALTCHA](lib/captcha.js), a self-hosted proof-of-work check: no third-party script or cookies, light on slow connections, and each proof can be used only once. (Cloudflare Turnstile was considered; a second challenge would add a third party and page weight without stopping more spam.) Email auto-replies and matching inquiries to donors are still open. |
| Impact page | Complete | Results come from approved field checklists, comparing each family's first and latest visit ([lib/impact.js](lib/impact.js)); figures for fewer than 5 families are hidden. Money comes from donations and budgets ([lib/accountability.js](lib/accountability.js)). The gift picker shows that online payments are unavailable. |
| Cookie consent and preferences | Complete | Visitors can choose Essential only or Accept all and change that choice on the [cookie settings page](https://solomonrise.2-03.is404.net/cookies). |
| Responsive public site | Complete | The team accepted the mobile site check. The public menu was also checked at phone and desktop widths. |
| WCAG 2.2 AA and Lighthouse accessibility 90+ on every page | Built, check pending | All 10 live pages available without sign-in scored 100 on desktop and mobile ([public keyboard fixes](https://github.com/lukeevans707/Solomonsolutions/pull/17)). Signed-in staff pages were audited locally on 3 Dec as admin, editor and viewer (about 25 pages: axe-core WCAG 2.2 AA, Lighthouse 100, keyboard pass, 320px reflow); fixes for focus-ring contrast, the cut-off admin menu, the account panel and form-error focus are in the audit PR. Remaining: the in-page website editor (`/?edit=1`) scores 96 (list items given a button role); Lighthouse and axe cannot check everything, so no screen reader pass has been done, and the field app was only checked on its PIN screen (signed-in field pages and the production site were not audited). |
| Sydney deployment, DNS and HTTPS | Complete | GitHub Actions deploys to Elastic Beanstalk in Sydney. The [live site](https://solomonrise.2-03.is404.net/) served over HTTPS, and the [deployment for PR #17](https://github.com/lukeevans707/Solomonsolutions/actions/runs/46786802645) succeeded. |

### Staff portal and field app

| Requirement | Status | Evidence or remaining work |
| --- | --- | --- |
| Google sign-in for staff and field agents | Complete | The team accepted the Google sign-in card. Production Google sign-in reaches the app’s account access check. An existing admin can grant access to approved Google emails. See [Sign-in](#sign-in-google). |
| Admin, editor and viewer permissions | Complete | Server-side permissions were merged in [PR #15](https://github.com/lukeevans707/Solomonsolutions/pull/15). Verify each role with an approved account. |
| Donor CRM, contact records and filters | Complete | Contacts, donors and inquiries each have a list with search, filters, sorting and paging, summary tiles, and a detail page (see [lib/list.js](lib/list.js), [lib/crm.js](lib/crm.js), [lib/inquiries.js](lib/inquiries.js)). Contacts filter by field events and village; donors by type, country, giving, newsletter and follow-up; inquiries by status, interest and age. Staff can record gifts, and inquiries show a matching donor and an Add as donor shortcut. Admins see each record's change history. Checked locally with generated data; verify with real records and each role on production. |
| Field records review, approval and sync conflict handling | Built, check pending | Synced events are approved automatically. Possible duplicates from different agents are flagged for staff review; older queued edits can still produce version conflicts. Verify with signed-in devices and the production database. |
| Admin-only CSV export, staff notifications and overdue flags | Complete | Admins can export the donor list (with the current filters) to CSV, and each export is written to the audit log. New inquiries still unanswered after five business days are flagged overdue and included once in a reminder to `srcaadmin@gmail.com`. Admins are emailed about each new inquiry through Amazon SES ([lib/notify.js](lib/notify.js)); the visitor gets a confirmation email, and opted-in supporters get a weekly newsletter ([lib/outreach.js](lib/outreach.js)). While the AWS account is in the SES sandbox, only verified recipients and the SES test simulator can receive email. |
| Story editing, drafts, publishing and version history | Built, check pending | Drafts and published stories save to PostgreSQL. Publication requires recorded consent; full version history still needs verification. |
| Installable field app and family check | Complete | The field app has a manifest and service worker. Every family visit (home check-in, water, sanitation, school, home repair, food support) asks one four-question family check: children going to school, clean working water, a safe home in good repair, and enough food (migration 034). The older, longer WASH and schooling answers stay on record, and visits still queued from before the change are accepted as they were saved. |
| Offline visit save, sync and receipt confirmation | Built, check pending | In Chrome at phone width, a visit stayed queued after reload and synced once after simulated reconnection. The app showed an upload confirmation. Uploads pause when the phone loses signal (requests in flight are cancelled and kept in the queue, with a "Paused" note) and resume on their own when it returns, retrying every 15 seconds to 2 minutes if the connection is still poor ([field/public/outbox.js](field/public/outbox.js)). Repeat on a signed-in phone. |
| GPS, notes and photos on a field visit | Built, check pending | The visit form captures coordinates and notes and has a photo upload endpoint. A signed-in phone run with an approved sample photo is still needed. |
| Photo and guardian consent on a field event | Built, check pending | Selecting a photo asks who consented, when, and whether a child is shown. A parent or guardian must consent for a child. Verify on a real phone. |
| Add event | Built, check pending | Events are saved on the phone and uploaded when connected. Verify on a real phone. |
| Resumable background photo uploads | Built, check pending | The field queue retries individual photo uploads. A real device check of background upload and retries is still needed. |
| Audit logging of sensitive actions | Complete | Sign-ins (including refused ones), sign-outs, staff access changes, refused actions by signed-in staff, field events, photo uploads and story publication go to an append-only `AuditLog` table. The database refuses edits and deletes. Admins read it at `/admin/audit`. Google sign-in and the production database still need a check. Contact, donor and inquiry changes are logged in the same transaction as the change. See [lib/audit.js](lib/audit.js). |
| Daily backups and tested restore | Complete | The AWS template configures seven days of RDS backup retention. A restore test passed on 2 Dec 2026; see `infra/RESTORE.md`. |
| AI inquiry triage, reply drafts and human review | Built, check pending | **Triage is built:** when someone submits the form, Claude suggests a type, pillar, spam likelihood and summary ([lib/triage.js](lib/triage.js), [lib/ai.js](lib/ai.js)). The AI's suggestion is stored, but since the inquiry page was removed (December 3) staff no longer have a screen to confirm or change it. It runs after the visitor is thanked, never sends name or email, has a daily limit, and if it fails staff sort by hand. **Reply drafts** ([lib/replies.js](lib/replies.js)) were on the inquiry page, which was removed (December 3); the code remains but has no screen until it is moved into the board's card window. Claude drafts from SRCA's approved facts ([data/srca-facts.js](data/srca-facts.js)), staff edit and approve, and the approved text is locked and shown ready to copy (nothing is sent; SES isn't set up). Any link, email or number the AI adds that isn't in the facts or the visitor's message is flagged, and approving needs a tick. **Story drafts are built too** ([lib/story-assist.js](lib/story-assist.js)): an editor enters approved, non-identifying notes (emails, phones and links are refused; possible names need a tick), Claude suggests a headline, summary and story, the page flags numbers and names not in the notes, and publishing needs the editor to confirm they checked every fact. See [docs/ai-features.md](docs/ai-features.md) for the narration and practice questions. Needs a real key in the app secret to run on production. |
| Field reports per day metric for signed-in users | Built, check pending | The backlog calls for an in-app metric. Its display and counts still need verification. |

Run the automated tests with `node --test test/*.test.js` (163 pass; one existing test, `beneficiary-date-picker`, fails because `dayjs` is not installed). Test logins for graders were emailed to the TAs separately and are not stored in this repository.

## Sample data

`db/seed/sample-data.sql` fills every table with made-up but realistic data for demos and IS 402: projects, field agents, about 100 families (most with a first and a recent home check-in, so the home page figures and the Impact page have enough families to show), field visits with GPS and checklists, donors, donations, 2025 and 2026 budgets, inquiries, stories, and labor days with expenses every few days for the businesses (Klin Koko's days don't count on the website while it is hidden). Each sample row is tagged, so it can be removed without touching real data.

**Locally:** run `npm run sample:load`. Use `npm run sample:remove` to take it out again.

**On AWS:** the database is private, so the load runs on the app server through CloudShell:

```bash
IID=$(aws ec2 describe-instances --region ap-southeast-2 --filters Name=tag:elasticbeanstalk:environment-name,Values=srca-0203 Name=instance-state-name,Values=running --query 'Reservations[0].Instances[0].InstanceId' --output text)
CID=$(aws ssm send-command --region ap-southeast-2 --instance-ids "$IID" --document-name AWS-RunShellScript --comment "sample data" --parameters 'commands=["/opt/elasticbeanstalk/bin/get-config environment > /tmp/srca-e.json","cd /var/app/current && node scripts/sample-data.js load --eb-env /tmp/srca-e.json","rm -f /tmp/srca-e.json"]' --query Command.CommandId --output text)
sleep 10; aws ssm get-command-invocation --region ap-southeast-2 --command-id "$CID" --instance-id "$IID" --query '[Status,StandardOutputContent,StandardErrorContent]' --output text
```

Replace `load` with `remove` to delete the sample data.

Loading again is safe after people have used the site: gift corrections, notes and replies that staff added to sample donors, gifts or inquiries are removed with them, and sample records that real records point at (for example a real field visit by a sample field agent) are kept and reused instead of added twice.

## Importing photos

Photos uploaded straight to the bucket (for example the `People Pictures/` folder) are not in the Photo library until they are imported with `scripts/import-photos.js`. It converts each image to a JPEG the site can show (iPhone HEIC photos included), turns it upright, shrinks it under the 3 MB limit and adds it to Site Editor > Photos, marked as consented (SRCA confirmed consent for this folder on 2026-12-03) with a description from its file name. PDFs and other files are left alone, and the originals stay in the folder unless you add `--delete-source` to step 2.

Converting iPhone photos takes more memory than the app server has (a one-step import on the server took the website down), so it runs in two steps. Either step can be run again at any time: nothing is converted or imported twice, including photos an earlier import already added.

**Step 1: convert, on a laptop.** Sign in to AWS in a terminal (`aws login`), then from the project folder (`npm install` first):

```bash
S3_BUCKET=<bucket> AWS_REGION=ap-southeast-2 node scripts/import-photos.js --convert --dry-run
```

```bash
S3_BUCKET=<bucket> AWS_REGION=ap-southeast-2 node scripts/import-photos.js --convert
```

The bucket name is the app's `S3_BUCKET` setting (Elastic Beanstalk > srca-0203 > Configuration > Environment properties). Each converted photo is saved as `library/<id>.jpg` with a small note in `photo-imports/` saying which original it came from. The website is not touched.

**Step 2: register, on the app server through CloudShell.** This only adds database rows, so it takes seconds:

```bash
IID=$(aws ec2 describe-instances --region ap-southeast-2 --filters Name=tag:elasticbeanstalk:environment-name,Values=srca-0203 Name=instance-state-name,Values=running --query 'Reservations[0].Instances[0].InstanceId' --output text)
CID=$(aws ssm send-command --region ap-southeast-2 --instance-ids "$IID" --document-name AWS-RunShellScript --comment "register photos" --parameters 'commands=["/opt/elasticbeanstalk/bin/get-config environment > /tmp/srca-e.json","cd /var/app/current && node scripts/import-photos.js --register --eb-env /tmp/srca-e.json","rm -f /tmp/srca-e.json"]' --query Command.CommandId --output text)
sleep 15; aws ssm get-command-invocation --region ap-southeast-2 --command-id "$CID" --instance-id "$IID" --query '[Status,StandardOutputContent,StandardErrorContent]' --output text
```

Add `--dry-run` after `--register` to see what it would add first. Use `--prefix "Other folder/"` in step 1 for a different folder. Locally (no `S3_BUCKET`) both steps use `.local-uploads/`, and running the script with no step option does both at once on that machine.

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
| `admin` | Everything, including Staff access, the Audit log and all of Site Editor |
| `editor` | Staff portal (`/admin`) except Staff access, the Audit log and Site Editor |
| `viewer` | Staff portal: reads People, moves inquiries on the board and logs contacts; every other form post is blocked |
| `field` | Field app (`/field`), with a 30-day session for offline work |

The staff portal applies more specific permissions (`ROLE_PERMISSIONS` in [lib/admin-access.js](lib/admin-access.js)):

- **Viewer:** reads Beneficiaries, Inquiries and Donors; moves inquiry cards between stages and adds contacts (calls, emails) to a card. Can't see Partners or edit beneficiaries, donors or anything else.
- **Editor:** everything in between: edits beneficiaries and donors, converts signed inquiries into donors, exports donors, requests and approves gift corrections (never their own), manages Partners, and approves field reports, field events and business reports.
- **Admin:** everything an editor can do, plus Staff access, the Audit log and the whole Site Editor (Website, Stories, Version history, Photos, Businesses).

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
- **MFA (2-Step Verification):** the second factor is Google's own 2-Step Verification; SRCA never handles passwords or codes. On each sign-in the app asks Google for the `amr` claim (how the person signed in) and records the result as *confirmed*, *not used* or *not reported* (`lib/mfa.js`). It shows in the admin account panel and in each sign-in's audit log entry. `STAFF_MFA` controls what happens:
  - `record` (default): sign-in works as before; the result is only recorded.
  - `require`: admins, editors and viewers are refused unless Google confirms MFA. Field-only agents are exempt (offline work; they use a device PIN and can't open the admin portal).
  - `off`: don't ask Google.

  **Google only sends `amr` when the Google Cloud project is published and verified and "Authentication strength claims" is on** (Google Auth Platform > Settings > Advanced settings; see [Google's security bundle docs](https://developers.google.com/identity/siwg/security-bundle)). Until then every sign-in records *not reported*. **Lockout risk:** turn on `require` only after the audit log shows *confirmed* for every admin, or every staff sign-in, admins included, will be refused until `STAFF_MFA` is changed back on the server. Workspace accounts can also have 2-Step Verification enforced by the Workspace admin.
- **Username and password accounts (no Google needed):** staff can sign in with a username (their email) and password on `/staff/login`, and field agents can do the same on `/field/login` (30-day session and the device PIN work as with Google; "Forgot PIN" asks for the password again); Google stays available as an alternative. Accounts come two ways. (1) **Sign-up:** anyone can ask for an account at `/staff/register`, but a new sign-up has *no access* (and no role) until an admin approves it on the Staff access page (`/admin/staff`) and picks admin, editor, viewer or field agent; signing up with an email that already has an account does nothing and looks the same, so it can't take over an account or reveal who has one. (2) **Server command:** `npm run staff:password -- ta@example.com viewer "TA Grader"` creates or updates an account and prints a random password once (`-- ta@example.com --clear` removes the password). The first admin without Google is made this way with the `admin` role. Passwords are at least 12 characters and are stored only as a salted scrypt hash (`lib/password.js`). Sign-ups are not emailed a confirmation link: the admin's approval is the only gate, so an address that can't receive mail (for example while SES is still in the sandbox) never blocks anyone. Signed-in people change their own password at `/account/password`, which also signs out their other sessions. Five wrong passwords lock an account for 15 minutes, the sign-in and sign-up routes are rate limited per IP, every failure looks the same, and sign-ups, approvals, password changes, sign-ins and lockouts are audit logged (never the passwords). **Known limits:** these accounts do **not** use 2-Step Verification (the account panel and audit log show "not used: password sign-in", and `STAFF_MFA=require` doesn't apply to them), and there is no emailed "forgot password" link until email sending (SES) is set up: an admin resets a password with the command above. Switch features off with `SELF_SIGNUP=off` (close sign-up) or `PASSWORD_LOGIN=off` (no password sign-in at all).
- **Field app sync:** signed-out API calls get `401` (never a redirect), so queued visits stay on the phone until the agent signs in again.
- **Field PIN:** after signing in, set a PIN on each device. A forgotten PIN can be reset after signing in again with the same Google account. The PIN is a screen lock, not device encryption. Names and queued event details remain sensitive, and a shared browser profile can expose or upload another person's queued entries.
- **Offline data:** the people directory stores only names and IDs. New events and photos stay queued until uploaded; shared events are not downloaded for offline editing.
