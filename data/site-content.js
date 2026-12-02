// Content for the public site until the database exists.
// Rule: only values SRCA has actually given us are filled in. Everything else
// is null or an empty list, and the pages show a placeholder for it.
// When the ERD and database are ready, replace these with Knex queries that
// return the same shape.

// Source: SRCA kickoff deck ("SR&C program data, November 2026").
// The brief says headline results should eventually be calculated from
// approved field entries; these are the client's own figures until then.
//
// SHOWCASE IDEAS: the team removed the "Results so far" (home) and "Services
// delivered" (accountability) sections to simplify the site, but these figures
// are worth bringing back somewhere, ideally calculated from approved field
// entries with an as-of date: children kept in school, WASH stations built,
// people with clean water, local employees, widows and single mothers fed,
// microloans provided. Today only the About page uses them, in the pillar facts.
const programStats = {
  source: 'SRCA program data',
  asOf: 'November 2026', // the deck gives a month, not a day
  childrenInSchool: 977,
  washStations: 105,
  peopleWithCleanWater: 450, // deck says "450+"
  localEmployees: 110,
  widowsReceivingFood: 65,
  microloans: 600, // deck says "600+"
};

// Contact details shown in the team's chosen design (design/prototype).
const contact = {
  addressLines: ['Unit F, ACE Compound', 'Kukum Highway, Honiara'],
  email: 'solomonriseandcare@gmail.com',
  namedContact: null, // brief: donors want a named person; name not provided yet
};

// Pillar copy comes from the client's deck and the team's design.
const pillars = [
  {
    slug: 'education',
    name: 'Education',
    color: 'var(--blue)',
    fact: { value: programStats.childrenInSchool, label: 'children in school this year' },
    summary: "We pay school fees from nursery to Form 7, so no child stays home because their family can't pay.",
    points: ['Tuition through Church P-13 funds', 'Uniforms and books for families with no income', 'Mentoring toward higher education and trades'],
    image: { src: '/static/img/edu.webp', alt: 'Students in green school uniforms with SRCA staff outside their school', width: 900, height: 675 },
    example: {
      title: 'Ready for another school day',
      description: 'Students in green uniforms gather outside their school. Before a school day can begin, families need to cover fees, uniforms, and books. SRCA helps with those costs so children can keep learning.',
      context: {
        count: programStats.childrenInSchool,
        label: 'children in school this year',
        source: programStats.source,
        asOf: programStats.asOf,
      },
    },
  },
  {
    slug: 'basic-needs',
    name: 'Basic needs',
    color: 'var(--green)',
    fact: { value: programStats.washStations, label: 'WASH stations built' },
    summary: 'Clean water, safe homes and food support for the families who need them most, especially widows, the elderly and single parents.',
    points: ['Water tanks and washing sinks for 450+ people', 'Home repairs and cyclone reinforcement', 'Food support for 65 widows and single mothers'],
    example: {
      title: 'A place to wash, with water close by',
      description: 'A water tank and concrete sink stand side by side outdoors. The tank stores water close at hand, and the sink gives people a place to wash.',
      context: {
        count: programStats.washStations,
        label: 'water, sanitation, and hygiene stations built',
        source: programStats.source,
        asOf: programStats.asOf,
      },
      image: { src: '/static/img/tank3.webp', alt: 'Two people beside a water tank and a concrete washing sink', width: 800, height: 600 },
    },
    beforeAfter: {
      before: { src: '/static/img/before.webp', alt: "A family's home before repair: rusted iron walls leaning on a broken frame" },
      after: { src: '/static/img/after.webp', alt: "The same family's home after repair: raised blue house with a new roof and veranda" },
    },
  },
  {
    slug: 'job-creation',
    name: 'Job creation',
    color: 'var(--sun)',
    fact: { value: programStats.localEmployees, label: 'local people employed' },
    summary: 'A job first, then a business. Local crews build every tank and home, and small business classes help people start their own work.',
    points: ['Paid local build and repair crews', 'Small business classes in Honiara', "Women's café and farming pilots"],
    image: { src: '/static/img/jobs.webp', alt: 'Participants gather around a table for a small business class', width: 900, height: 675 },
    example: {
      title: 'Where a business can begin',
      description: 'Participants gather around a table for a small business class. For someone with an idea and no clear next step, these classes offer a place to learn how to start a business of their own.',
      context: {
        count: programStats.localEmployees,
        label: 'local people employed',
        source: programStats.source,
        asOf: programStats.asOf,
      },
    },
  },
];

// Founders and board: names, roles and photos not provided yet.
const leaders = [];

// Success stories are published from the staff Blog (Edit) page.
const stories = [];

// Accountability: donations and budgets now come from the database
// (lib/accountability.js). Reports and governance documents have no table yet.
const reports = []; // [{ title, year, url }]
const governanceDocs = []; // [{ title, url }]

module.exports = {
  programStats, contact, pillars, leaders, stories, reports, governanceDocs,
};
