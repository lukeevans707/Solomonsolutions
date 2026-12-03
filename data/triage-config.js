// The fixed lists the inquiry triage works from. The AI may only choose from
// these (its answer is checked against them), and staff choose from the same
// lists when they confirm or change a suggestion.
//
// TYPES and PILLARS come from what SRCA told us: the three program pillars
// (data/site-content.js) and the three ways to get involved on the site.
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

const SPAM_LEVELS = ['low', 'medium', 'high'];

const labelOf = (list, value) => (list.find((x) => x.value === value) || {}).label || null;

module.exports = { TYPES, PILLARS, SPAM_LEVELS, labelOf };
