// The ONLY facts the AI reply drafts may use about SRCA. Everything here comes
// from the kickoff deck figures and site copy already in data/site-content.js
// and views/public/about.ejs. Nothing is invented.
//
// If a visitor asks something these facts don't cover, the draft must say a
// team member will follow up and list the question for staff (needs_staff).
// To let the AI answer more, add a fact here that SRCA has actually given us.
const content = require('./site-content');

const stats = content.programStats;
const pillarLines = content.pillars.map((p) => `- ${p.name}: ${p.summary} Examples: ${p.points.join('; ')}.`).join('\n');

const FACTS = `Who we are:
- Solomon Rise & Care Association (SRCA) supports families in the Solomon Islands with dignity, faith and self-reliance.
- A couple serving a mission in the Solomon Islands founded SRCA in 2025. A local team in Honiara runs the organisation.

What we do (three pillars):
${pillarLines}

Program figures (${stats.source}, as of ${stats.asOf}):
- ${stats.childrenInSchool} children kept in school
- ${stats.washStations} WASH (water, sanitation and hygiene) stations built
- more than ${stats.peopleWithCleanWater} people with clean water
- ${stats.localEmployees} local employees
- ${stats.widowsReceivingFood} widows and single mothers receiving food
- more than ${stats.microloans} microloans provided

Contact: ${content.contact.email}`;

// What SRCA has NOT told us yet. Listed so the AI knows these are gaps and
// hands them to staff instead of guessing.
const NOT_PROVIDED = [
  'how to donate (methods, accounts, receipts or tax details)',
  'how volunteering, placements or visits work',
  'how partnerships or sponsorship work',
  'a named contact person, phone number, address or opening hours',
  'dates, prices, targets or promises of any kind',
];

// The tone comes from how the site itself writes: plain, warm and direct.
const TONE = 'Warm, plain and respectful. Short sentences and short paragraphs, everyday words, no hype, no jargon, no emojis. Thank the person sincerely. Never sound like a sales pitch.';

module.exports = { FACTS, NOT_PROVIDED, TONE, CONTACT_EMAIL: content.contact.email };
