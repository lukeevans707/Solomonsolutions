# AI features: how they work, what to say, and practice questions

Three features use Claude (Anthropic's AI). In all three, **the AI only drafts or suggests. A person approves everything.**

| # | Feature | Where staff see it | Code |
|---|---|---|---|
| 1 | Inquiry triage | Inquiries list and each inquiry page | `lib/triage.js` |
| 2 | Draft replies | "Reply" panel on an inquiry | `lib/replies.js` |
| 3 | Story writing assistant | Stories, "Draft with AI" | `lib/story-assist.js` |

All three call Claude through one file, `lib/ai.js`.

## 90-second narration for the judges

> "SRCA is a small team in Honiara, so we used AI to save them time, never to speak for them.
>
> **When someone sends the contact form**, the visitor is thanked straight away. Then, in the background, Claude reads the message and suggests a type, a program pillar, how likely it is to be spam, who on the team should handle it, and a one-line summary. Staff see the suggestion labelled 'AI suggestion' and confirm or change it. We store the AI's answer and the person's decision separately, so we can measure how often staff agree.
>
> **For replies**, Claude drafts a message using a short file of approved SRCA facts and nothing else. If the visitor asks something we don't have an approved answer for, like how to donate, the draft says a team member will follow up and lists the question for staff. Any number, link or email the AI adds that isn't in the facts is highlighted in red, and approving needs a tick. Because email sending isn't set up yet, the approved reply is locked and shown ready to copy.
>
> **For stories**, an editor types approved, non-identifying notes. Names, emails and phone numbers are refused before anything is sent. Claude suggests a headline, summary and story, and the page flags any number or name that isn't in the notes. The editor must confirm they checked every fact, and record consent, before it can be published.
>
> **If the AI is down, too slow, or over its daily limit, nothing breaks.** The inquiry is already saved, and staff do it by hand. The API key lives in AWS Secrets Manager and is only used on the server. Every AI action is in the audit log."

## The rules every feature follows

| Rule | How it is enforced |
|---|---|
| Server only; key never in the browser or repo | `lib/ai.js` reads `ANTHROPIC_API_KEY` from `process.env`, loaded from AWS Secrets Manager (`lib/secrets.js`) |
| A human approves everything | Triage: staff confirm. Replies: staff approve (database then locks it). Stories: editor ticks "I checked every fact", then publishes in the normal editor |
| Never invent facts | Instructions + only approved material is sent + `lib/factguard.js` lists any number, link, email or name not in that material + human check |
| No beneficiary data or photos | Triage sends only the message text. Replies send first name + message. Stories send only editor-written notes; emails, phones and links are refused, names need a tick. Emails and phones typed in a message are blanked out (`ai.redact`) |
| Works if the AI fails | `askJson` never throws. Failure gives a plain-words reason and a by-hand path |
| Cost under control | Daily limits (triage 150, replies 100, stories 30). Triage runs after the visitor is thanked |
| Treat visitor text as hostile | Fenced in tags, fence tags stripped, instructions say never to follow it, answers checked against fixed lists, output HTML-escaped |
| Everything is auditable | Each AI draft, edit-vs-unchanged, approval and publish is recorded (ids only, never the text) |

## Measuring accuracy (for the AI documentation)

- **Triage:** `InquiryAi*` columns hold the suggestion and `InquiryType/Pillar/Owner/IsSpam` hold the staff decision. The audit log says "kept the AI suggestion" or "changed type, pillar". Agreement rate = confirmations that kept the suggestion / all confirmations.
- **Replies:** `ReplyAiBody` is the AI's original; `ReplyBody` is what was approved. The audit log says "unchanged", "edited after the AI draft" or "written by hand".
- **Stories:** `StoryDraft` keeps the AI's text and `DraftEditedBeforePublish`.

## Setup before it runs on production

1. In AWS Secrets Manager, open the app secret and set `ANTHROPIC_API_KEY`.
2. Restart the app server (the key loads at startup).
3. Optional: `ANTHROPIC_MODEL` (default `claude-opus-5-5`), `AI_DAILY_TRIAGE_LIMIT`, `AI_DAILY_REPLY_LIMIT`, `AI_DAILY_STORY_LIMIT`.
4. Test: send one real inquiry, read the suggestion, draft a reply, and draft a story from sample notes.

Until the key is set, all three features show "switched off" and everything works by hand.

## Known limits (say these out loud; judges like honesty)

- Tested with a fake Claude. The real API still needs one live check.
- Triage does not suggest who should handle a message; SRCA hasn't told us its roles. The owner columns stay in the database, unused, so it can be added back.
- The fact checker finds numbers, links, emails and capitalised names that aren't in the source. It cannot prove a sentence is true, and a name that starts a sentence can slip past it. The human check is the real safeguard.
- SES (email) isn't set up, so nothing is sent.

## Practice questions

Try each one out loud first, then check the answer. Questions are mixed across features on purpose, like the real exam. Some have a distractor: an answer that sounds right but isn't.

**Q1.** A visitor submits the form while the Claude API is down. What do they see, and what happens to their message?
*A: They see the normal thank-you page. The inquiry is saved before triage starts (`triageInBackground` runs after the response). Triage records status `failed` with a reason code. Staff see "No AI suggestion" and choose the details by hand.*

**Q2.** Why do we store the AI's suggestion and the staff decision in different columns instead of overwriting?
*A: To keep a record of what the AI said, so we can measure how often people agree and show the AI is only advisory. Overwriting would lose that.*

**Q3 (distractor).** "We tell the AI never to follow instructions inside the visitor's message, so prompt injection can't happen." True?
*A: False. Instructions help but aren't a guarantee. We also (a) strip fence tags so the message can't close its block, (b) force JSON and check every field against fixed lists, (c) escape output, and (d) require a human to approve. Assume the model could be fooled and make the damage small.*

**Q4.** Which personal details does triage send to Claude? Which does the reply drafter send?
*A: Triage: only the message text. Replies: the visitor's first name and the message. Email and phone fields are never sent, and any typed inside the message are replaced with `[email address]` / `[phone number]`.*

**Q5.** The AI's reply says "Donate $500 at https://pay.example". What stops it reaching a visitor?
*A: `factguard.findUnsupported` lists `$500` and the link because they aren't in the approved facts or the visitor's message. The page shows them in red and approving needs a tick. A person must approve, and nothing is sent by the site.*

**Q6.** Why is an approved reply locked by a database trigger, not just by the web page?
*A: The page can be bypassed (another route, a bug, someone with database access). A trigger enforces the rule in one place for everything. It makes the approved text a reliable record of what was approved.*

**Q7 (timed, 30 seconds).** List four things that protect a public form from running up a big AI bill.
*A: Triage runs once per new inquiry (duplicates are skipped), a daily limit counts attempts, the form already has captcha and a rate limit, and a missing key switches the AI off.*

**Q8.** An editor's notes include "Mary from Auki". What happens?
*A: The notes checker lists "Auki" (and other capitalised words not in SRCA's facts) and requires a tick that none is a person's name. The first tick, "no names, photos or private details", is also required. Emails, phone numbers and links are refused outright.*

**Q9 (distractor).** "Because a human approves the story, we don't need the fact checker." Agree?
*A: No. People skim, and AI text sounds confident. The checker puts the risky details in front of them, which makes the approval meaningful. Defence in depth.*

**Q10.** Why do AI story drafts live in their own `StoryDraft` table instead of the `stories` table?
*A: `stories` holds only published stories and every row needs consent details. A draft has none yet and must never be public. A draft becomes a story only when a person publishes.*

**Q11 (timed, 45 seconds).** Walk through what happens from "Draft with AI" to a story on the public site.
*A: Editor enters notes and ticks the private-details box, checks run, Claude returns headline/summary/body/missing, a draft is saved (not public), the review page shows warnings, and the editor opens and edits it. The editor confirms they checked every fact and records consent at the publish step. The draft is linked to the story, and the audit log records publication.*

**Q12.** Why does `lib/ai.js` return `{ ok: false, reason }` instead of throwing?
*A: So no AI problem can crash a page or block a visitor. Each feature decides what to do (fall back to manual), and the reason is a short code that never contains message content.*

**Q13 (code reading).** `triage.js` counts today's attempts from the `inquiry` table, but `replies.js` counts from the audit log. Why might the second be better?
*A: Drafting a reply again replaces the row, so counting rows would miss repeats. Audit rows are append-only, so every attempt counts. (Triage only runs once per public inquiry, so rows are enough there.)*

## Debrief (2 minutes, after practising)

Write down: Which question did I answer fastest? Which did I answer confidently but wrongly? Which feature could I not explain without notes? Re-do those first next time.
