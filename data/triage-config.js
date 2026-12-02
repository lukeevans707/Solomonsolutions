// The fixed lists the inquiry triage works from. The AI may only choose from
// these (its answer is checked against them), and staff choose from the same
// lists when they confirm or change a suggestion.
//
// TYPES and PILLARS come from what SRCA told us: the three program pillars
// (data/site-content.js) and the three ways to get involved on the site.
//
// OWNERS are PLACEHOLDER team roles. SRCA hasn't told us who handles what, so
// these are sensible names for a small nonprofit, not real people or jobs.
// TODO(client): replace with SRCA's real roles or staff once they confirm them.
const TYPES = [
  { value: 'donate', label: 'Donate', hint: 'Wants to give money or goods, or asks how to give or sponsor.' },
  { value: 'volunteer', label: 'Volunteer', hint: 'Offers time or skills, or asks how to help in person or from afar.' },
  { value: 'partner', label: 'Partner', hint: 'A school, church, business, university or funder proposing to work together.' },
  { value: 'other', label: 'Other', hint: 'Questions, media, complaints, a family asking for help, anything else.' },
];

const PILLARS = [
  { value: 'education', label: 'Education' },
  { value: 'basic_needs', label: 'Basic needs' },
  { value: 'job_creation', label: 'Job creation' },
  { value: 'none', label: 'None or unclear' },
];

const OWNERS = [
  { value: 'donor_relations', label: 'Donor relations' },
  { value: 'volunteer_coordination', label: 'Volunteer coordination' },
  { value: 'partnerships', label: 'Partnerships' },
  { value: 'programs', label: 'Programs team' },
  { value: 'general', label: 'General inbox' },
];

const SPAM_LEVELS = ['low', 'medium', 'high'];

const labelOf = (list, value) => (list.find((x) => x.value === value) || {}).label || null;

module.exports = { TYPES, PILLARS, OWNERS, SPAM_LEVELS, labelOf };
