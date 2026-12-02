const crypto = require('crypto');
const { getDb } = require('./db');
const { slots } = require('./site-images');

// Only deliberately selected public copy can be changed through this feature.
const defaults = Object.freeze({
  'home.heading': 'Local support for families',
  'home.intro': 'Solomon Rise & Care supports families through education, basic needs and local jobs.',
  'home.stories': 'Stories from families and crews',
  'home.involved': 'Get involved',
  'home.involvedIntro': 'Volunteer, donate or partner with SRCA.',
  'about.heading': 'Care built in community',
  'about.intro': 'SRCA supports families in the Solomon Islands with dignity, faith and self-reliance.',
  'about.projects': 'Our projects',
  'about.projectsIntro': 'Local Church leaders and Relief Society sisters identify families who need help. Local SRCA crews carry out the work, creating jobs in the community.',
  'about.leaders': 'Founders and leadership',
  'about.leadersIntro': 'A couple serving a mission in the Solomon Islands founded SRCA in 2025. A local team in Honiara runs the organization.',
  'impact.heading': 'Our impact',
  'impact.intro': 'What has changed for the families we work with, where the money goes, and where we work.',
  'impact.results': 'Results for families',
  'impact.resultsIntro': 'Every figure comes from field visits checked by SRCA staff. Open a figure to see how we measure it.',
  'impact.donations': 'Donations',
  'impact.split': 'How each dollar is used',
  'impact.give': 'Give a gift',
  'impact.giveIntro': 'Choose what your gift pays for. Add as many as you like, then donate.',
  'impact.where': 'Where our impact is spread',
  'involved.heading': 'Get involved',
  'involved.intro': 'Volunteer, donate or partner with SRCA. Choose how you would like to help, then send us a message.',
  'contact.heading': 'Contact us',
  'contact.intro': "Questions about SRCA's work in the Solomon Islands? We'd like to hear from you.",
  'contact.emailHeading': 'Email SRCA',
  'footer.tagline': 'Supporting families across the Solomon Islands.',
  'privacy.title': 'Privacy policy',
  'privacy.intro': 'What information we collect, why we need it, and how we keep it safe.',
  'privacy.summaryTitle': 'The short version',
  'privacy.summary1': 'We collect only what we need to help families and reply to you.',
  'privacy.summary2': 'We never sell your information.',
  'privacy.summary3': 'SRCA staff check everything before it is sent or published.',
  'privacy.summary4': 'We show photos or stories only with consent. A parent or guardian must consent for a child.',
  'privacy.summary5': 'You can ask to see, fix or remove your information at any time.',
  'privacy.who': '1. Who we are',
  'privacy.whoText': 'Solomon Rise & Care Association (SRCA) is a non-profit in Honiara, Solomon Islands. We help families with education, basic needs and jobs. "We" means SRCA.',
  'privacy.collect': '2. What we collect',
  'privacy.visit': 'When you visit our website',
  'privacy.visitText': 'Our servers briefly record your IP address, the page you request and your browser type. We use these records to fix problems and stop attacks.',
  'privacy.message': 'When you send us a message',
  'privacy.messageUse': 'We use this information to reply. We send the newsletter only if you tick the box.',
  'privacy.staff': 'When SRCA staff sign in',
  'privacy.staffText': 'Staff sign in with Google. Google gives us their name, email and account number, but not their password. We record their role and last sign-in.',
  'privacy.field': 'When our field team visits a family',
  'privacy.fieldIntro': 'Our field officers record visits on a phone. Records can include:',
  'privacy.consent': "We use photos or stories on our website only with the person's consent. A parent or guardian must consent for a child. If consent is withdrawn, we remove the photo or story from the website.",
  'privacy.ai': '3. How we use AI',
  'privacy.aiIntro': 'We use Claude, an AI tool made by Anthropic, to help our small team:',
  'privacy.aiText': 'AI never sends anything itself. Staff read every draft and decide whether to change, send or discard it. AI runs on our server, not in your browser. We do not send it the personal details or photos of families we help.',
  'privacy.share': '4. Who else sees it',
  'privacy.shareIntro': 'We never sell or rent your information. We share only what is needed with companies that run parts of our system:',
  'privacy.shareText': 'These companies can see your IP address when your browser loads fonts or maps. We may also share information if the law requires it.',
  'privacy.cookies': '5. Cookies',
  'privacy.cookiesIntro': 'A cookie is a small file a website saves in your browser. The first time you visit, we ask which cookies you allow.',
  'privacy.keep': '6. How long we keep it',
  'privacy.keepText': 'We do not delete contact records by accident or to hide history. If you ask us to remove your information, we remove your personal details and mark the record as closed.',
  'privacy.safe': '7. How we keep it safe',
  'privacy.rights': '8. Your choices',
  'privacy.rightsIntro': 'You can ask us to:',
  'privacy.rightsText': 'Families we help can also ask their SRCA field officer or local Church leader to pass on a request. We reply within 30 days, at no cost.',
  'privacy.contact': '9. Contact us',
  'privacy.contactIntro': 'For privacy questions or requests about your information:',
  'privacy.contactText': 'If this policy changes, we will update the date at the top of the page.',
  'privacy.collect1': 'how you want to help, and your type of organization',
  'privacy.collect2': 'your name, email and message',
  'privacy.collect3': "your organization's name and your phone number, if you choose",
  'privacy.collect4': 'whether you want our newsletter',
  'privacy.field1': 'names, phone numbers and villages or addresses of people we help, and sometimes birth dates, for example to pay school fees',
  'privacy.field2': 'notes on help given and receipts for money spent',
  'privacy.field3': 'GPS location, only when the officer taps "Use my location"',
  'privacy.field4': 'photos',
  'privacy.field5': 'who consented to photos or a story, and when',
  'privacy.ai1': 'sort new messages so the right staff member sees them first',
  'privacy.ai2': 'draft replies and donor updates',
  'privacy.safe1': 'Our database is on a private network that the internet cannot reach.',
  'privacy.safe2': 'The database and photo storage are encrypted.',
  'privacy.safe3': 'System passwords are kept in AWS Secrets Manager, a locked vault, not in our code.',
  'privacy.safe4': 'Staff see only what their role needs. The four roles are admin, editor, viewer and field officer.',
  'privacy.safe5': 'Google sign-in can ask staff for a second check (two-step sign-in).',
  'privacy.companyCaption': 'Companies that help run this website',
  'privacy.companyColumn': 'Company',
  'privacy.companyPurpose': 'What they do for us',
  'privacy.aws': 'Hosts the website, database and photos in Sydney, Australia, and sends our emails.',
  'privacy.google': 'Provides staff sign-in and website fonts.',
  'privacy.anthropic': 'Runs the Claude AI described above.',
  'privacy.cloudflare': 'Checks forms for spam from robots.',
  'link.about': 'About our work',
  'link.involved': 'Get involved',
  'link.contact': 'Contact us',
  'link.privacy': 'Privacy policy',
  'footer.heading': 'Get in touch',
});

async function locals(req, res, next) {
  const editing = req.method === 'GET' && req.query.edit === '1' && req.session && req.session.user && req.session.user.role === 'admin';
  let values = {};
  let images = {};
  let available = false;
  try {
    const dbp = getDb();
    if (dbp) {
      const rows = await (await dbp)('sitetext').select('textkey', 'textvalue');
      values = Object.fromEntries(rows.map((row) => [row.textkey, row.textvalue]));
      try {
        const selected = await (await dbp)('siteimage as s')
          .join('siteimageasset as a', 's.objectkey', 'a.objectkey')
          .where('a.withdrawn', false).select('s.imagekey', 'a.alttext');
        images = Object.fromEntries(selected.filter((row) => Object.hasOwn(slots, row.imagekey)).map((row) => [row.imagekey, row.alttext]));
      } catch (err) {
        console.error('site images: could not load:', err.message);
      }
      available = true;
    }
  } catch (err) {
    console.error('site text: could not load:', err.message);
  }
  if (editing && !req.session.siteTextToken) req.session.siteTextToken = crypto.randomBytes(32).toString('hex');
  if (editing) res.set('Cache-Control', 'private, no-store');
  res.locals.siteText = (key) => Object.hasOwn(defaults, key) ? (values[key] ?? defaults[key]) : '';
  res.locals.siteImage = (key, fallback) => Object.hasOwn(images, key)
    ? { ...fallback, src: `/site-image/${encodeURIComponent(key)}`, alt: images[key] }
    : fallback;
  res.locals.siteTextEditing = Boolean(editing);
  res.locals.siteTextAvailable = available;
  res.locals.siteTextToken = editing ? req.session.siteTextToken : '';
  res.locals.siteTextLink = (href) => {
    if (!editing) return href;
    const url = new URL(href, 'http://local');
    url.searchParams.set('edit', '1');
    return url.pathname + url.search + url.hash;
  };
  const exitUrl = new URL(req.originalUrl, 'http://local');
  exitUrl.searchParams.delete('edit');
  res.locals.siteTextExit = exitUrl.pathname + exitUrl.search + exitUrl.hash;
  next();
}

module.exports = { defaults, locals };
