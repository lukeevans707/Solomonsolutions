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
    points: ['School fees supported through Church funds', 'Uniforms and books for families with no income', 'Mentoring toward higher education and trades'],
    image: { src: '/static/img/edu.webp', alt: 'Students in green school uniforms with SRCA staff outside their school', width: 900, height: 675 },
    example: {
      title: 'A place at the classroom desk',
      description: 'Inside the classroom, students in green uniforms sit at long desks. For families without a source of income, school fees and supplies can put a seat in class out of reach. SRCA helps cover tuition and provides books and uniforms for families who need them.',
      image: { src: '/static/img/class.webp', alt: 'Students in green school uniforms seated at desks inside a classroom', width: 300, height: 225 },
    },
  },
  {
    slug: 'basic-needs',
    name: 'Basic needs',
    color: 'var(--green)',
    fact: { value: programStats.washStations, label: 'water and sanitation stations built' },
    summary: 'Clean water, safe homes and food support for the families who need them most, especially widows, the elderly and single parents.',
    points: ['Water tanks and washing sinks for 450+ people', 'Home repairs and cyclone reinforcement', 'Food support for 65 widows and single mothers'],
    example: {
      title: 'From the roof to the washing sink',
      description: 'A pipe leads from the roof toward the water tank, and a concrete sink stands just beside it. The tank keeps water close at hand. The sink gives people a place to wash right where the water is stored.',
      image: { src: '/static/img/tank3.webp', alt: 'Two people stand beside a water tank with a roof pipe above it and a concrete sink alongside', width: 800, height: 600 },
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
      title: 'Raising the frame of a home',
      description: 'A timber frame stands above the ground, with the shape of a home visible before the walls and roof go on. SRCA hires local crews for construction and repairs, so work on a home also provides paid work in the community.',
      image: { src: '/static/img/build.webp', alt: 'A raised timber house frame under construction, with a person standing alongside', width: 300, height: 200 },
    },
  },
];

// Founders, from SRCA's own "Our Founders" bio (SRCA Founders Bio.docx).
// Corey and Janis Lindley founded SRCA together and still fund it. Only
// facts in that bio go here. No photo of them was provided, so the page
// shows initials instead of guessing which staff photo is which person.
const leaders = [
  {
    name: 'Corey Lindley',
    role: 'Co-founder',
    bio: 'Corey built his career growing wellness businesses, as CFO of Nu Skin Enterprises and as CFO and then CEO of doTERRA International.',
  },
  {
    name: 'Janis Lindley',
    role: 'Co-founder',
    bio: 'Janis founded and supports several charities, including Bridle Up Hope Mapleton, an equine therapy nonprofit for girls and women.',
  },
];

// Success stories are published from the staff Blog (Edit) page.
const stories = [];

// Accountability: donations and budgets now come from the database
// (lib/accountability.js). Reports and governance documents have no table yet.
const reports = []; // [{ title, year, url }]
const governanceDocs = []; // [{ title, url }]

// Impact page "give a gift" picker, inspired by the Giving Machines: each
// project has one gift with a set price. Prices are placeholders until SRCA
// confirms them (USD). Payments aren't connected: the page says so.
const givingOptions = [
  { key: 'water', project: 'Clean water', gift: 'Clean water supply', amount: 50, image: '/static/img/tank.webp',
    text: 'Pipes, a tap and tank fittings that bring water to one family\'s home.' },
  { key: 'sanitation', project: 'Sanitation', gift: 'Sanitation supplies', amount: 25, image: '/static/img/sink.webp',
    text: 'Soap, a handwashing station and toilet repairs for one family.' },
  { key: 'education', project: 'School enrollment', gift: 'School enrollment', amount: 40, image: '/static/img/edu.webp',
    text: 'One term of school fees, so a student can enroll and stay in class.' },
  { key: 'jobs', project: 'Jobs', gift: 'Job clothes', amount: 30, image: '/static/img/jobs.webp',
    text: 'Work clothes and safety boots for someone starting a job with an SRCA crew.' },
];

module.exports = {
  programStats, contact, pillars, leaders, stories, reports, governanceDocs, givingOptions,
};
