// Editable website text. Templates call siteText('home.heading') instead of
// hard-coding the words, so admins can change them without a deploy.
const crypto = require('crypto');
const { getDb } = require('./db');
const { slots } = require('./site-images');
const photos = require('./photos');

// Only deliberately selected public copy can be changed through this feature.
// Also the allow-list: only these keys can be saved, so the editor can't be
// used to inject text anywhere else on the page.
const defaults = Object.freeze({
  'home.heading': 'Local support for families',
  'home.intro': 'Solomon Rise & Care supports families through education, basic needs and local jobs.',
  'home.stories': 'Stories from families and crews',
  'home.involved': 'Get involved',
  'home.involvedIntro': 'Volunteer, donate or partner with SRCA.',
  'about.heading': 'Solomon Rise & Care Association',
  'about.overviewTitle': 'About Solomon Rise & Care',
  'about.overviewText': 'Solomon Rise & Care Association (SRCA) is a nonprofit in the Solomon Islands. We support families through education, basic needs and local jobs.',
  'about.foldLabel': 'How it works',
  'about.projects': 'Our projects',
  'about.projectsExplanation': 'Local Church leaders and women identify families who need help. Local crews carry out the work, creating jobs.',
  'about.pillar.education.name': 'Education',
  'about.pillar.education.fact': 'children in school this year',
  'about.pillar.education.metric': 'families with children going to school',
  'about.pillar.education.summary': "We pay school fees from nursery to Form 7, so no child stays home because their family can't pay.",
  'about.pillar.education.point1': 'School fees supported through Church funds',
  'about.pillar.education.point2': 'Uniforms and books for families with no income',
  'about.pillar.education.point3': 'Mentoring toward higher education and trades',
  'about.pillar.basic-needs.name': 'Basic needs',
  'about.pillar.basic-needs.fact': 'water and sanitation stations built',
  'about.pillar.basic-needs.metric': 'families with their basic needs in good condition',
  'about.pillar.basic-needs.summary': 'Clean water, safe homes and food support for the families who need them most, especially widows, the elderly and single parents.',
  'about.pillar.basic-needs.point1': 'Water tanks and washing sinks for 450+ people',
  'about.pillar.basic-needs.point2': 'Home repairs and cyclone reinforcement',
  'about.pillar.basic-needs.point3': 'Food support for 65 widows and single mothers',
  'about.pillar.job-creation.name': 'Job creation',
  'about.pillar.job-creation.fact': 'local people employed',
  'about.pillar.job-creation.metric': 'earned by SRCA businesses to date',
  'about.pillar.job-creation.summary': 'A job first, then a business. Local crews build every tank and home, and small business classes help people start their own work.',
  'about.pillar.job-creation.point1': 'Paid local build and repair crews',
  'about.pillar.job-creation.point2': 'Small business classes in Honiara',
  'about.pillar.job-creation.point3': "Women's café and farming pilots",
  'about.history': 'Our history',
  'about.history1Year': 'The mission',
  'about.history1Title': 'Serving in the Solomon Islands',
  'about.history1Text': 'Corey and Janis Lindley spent 18 months in the Solomon Islands on a mission for The Church of Jesus Christ of Latter-day Saints. They saw families unable to pay school fees, living in unsafe homes and without clean water.',
  'about.history2Year': '2025',
  'about.history2Title': 'SRCA is founded',
  'about.history2Text': 'Together with local Solomon Islanders, the Lindleys founded Solomon Rise & Care to help families through education, safe homes, clean water and local jobs. A local team in Honiara runs the work.',
  'about.history3Year': '2026',
  'about.history3Title': 'Registered as a charitable trust',
  'about.history3Text': 'SRCA was registered under the Solomon Islands Charitable Trust Act and became an authorized provider of Church education funds, so school fee support is handled responsibly and fairly.',
  'about.partners': 'Our partners',
  'about.partnersIntro': 'Organizations that work alongside SRCA to support families.',
  'about.leaders': 'Founders and leadership',
  'about.leadersIntro': 'Corey and Janis Lindley founded SRCA with the support of local Solomon Islanders, after an 18-month mission in the Solomon Islands for The Church of Jesus Christ of Latter-day Saints. They continue to fund its work.',
  'impact.heading': 'Our impact',
  'impact.overview': 'What has changed for the families we work with and where donations go.',
  'impact.results': 'Results for families',
  'impact.resultsSummary': 'These figures come from approved field visits. Open a figure to see how we measure it.',
  'impact.donations': 'Donations',
  'impact.split': 'How each dollar is used',
  'impact.give': 'Give a gift',
  'impact.giveDescription': 'Choose a gift to see its cost.',
  'involved.heading': 'Get involved',
  'involved.intro': 'Volunteer, donate or partner with SRCA. Choose how you would like to help, then send us a message.',
  'footer.tagline': 'Supporting families across the Solomon Islands.',
  'footer.legal': 'Solomon Rise and Care Association is a registered charitable trust in the Solomon Islands (CT 134 of 2026, Charitable Trust Act).',
  'privacy.title': 'Privacy policy',
  'privacy.intro': 'What information we collect, why we need it, and how we keep it safe.',
  'privacy.summaryTitle': 'The short version',
  'privacy.summary1': 'We collect only what we need to help families and reply to you.',
  'privacy.summary2': 'We never sell your information.',
  'privacy.summary3': 'Staff review photos and stories before they are published.',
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
  'privacy.aiText': 'AI never sends anything itself. Staff read every draft and decide whether to change, send or discard it. AI runs on our server, not in your browser. We do not send it the personal details or photos of families we help. Message text is sent with email addresses and phone numbers removed.',
  'privacy.share': '4. Who else sees it',
  'privacy.shareIntro': 'We never sell or rent your information. We share only what is needed with companies that run parts of our system:',
  'privacy.shareInfo': 'These companies can see your IP address when your browser loads fonts. We may also share information if the law requires it.',
  'privacy.cookies': '5. Cookies',
  'privacy.cookiesIntro': 'A cookie is a small file a website saves in your browser. The first time you visit, we ask which cookies you allow.',
  'privacy.keep': '6. How long we keep it',
  'privacy.keepText': 'We do not delete contact records by accident or to hide history. If you ask us to remove your information, we remove your personal details and mark the record as closed.',
  'privacy.safe': '7. How we keep it safe',
  'privacy.rights': '8. Your choices',
  'privacy.rightsIntro': 'You can ask us to:',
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
  'privacy.ai1': 'sort new messages by topic and flag likely spam',
  'privacy.ai2': 'draft replies to messages and first drafts of stories for our editors to check',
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
  'link.privacy': 'Privacy policy',
});

// Middleware for every public page. Loads saved text and photo choices and puts
// siteText(), siteImage() and siteTextLink() on res.locals for the templates.
// If the database is down, pages fall back to the defaults instead of breaking.
async function locals(req, res, next) {
  const isAdmin = req.method === 'GET' && req.session && req.session.user && req.session.user.role === 'admin';
  // ?history=<version> (admins): the page as it was after that version, view
  // only, for Site Editor > Version history. 0 means today's text.
  const historyId = isAdmin && typeof req.query.history === 'string' && /^\d{1,18}$/.test(req.query.history) ? req.query.history : null;
  const editing = isAdmin && !historyId && req.query.edit === '1';
  let historyView = null;
  let values = {};
  let images = {};
  let available = false;
  try {
    const dbp = getDb();
    if (dbp) {
      // Saved edits override the defaults above, key by key.
      const rows = await (await dbp)('sitetext').select('textkey', 'textvalue');
      values = Object.fromEntries(rows.map((row) => [row.textkey, row.textvalue]));
      if (historyId) {
        // Required here, not at the top: site-text-history requires this file.
        const history = require('./site-text-history');
        const db = await dbp;
        const changes = historyId === '0' ? [] : await history.versionChanges(db, historyId);
        if (changes) {
          if (historyId !== '0') values = await history.textAt(db, historyId);
          historyView = { changes: changes.map((c) => ({ key: c.key, previous: c.previous })) };
        }
      }
      try {
        const db = await dbp;
        // Photo choices for the site's image slots. A photo is used only if it is still allowed on the public site
        // (photos.isUsable, which covers consent); otherwise the template's own image is shown.
        const selected = await db('siteimage as s')
          .join('photo_library as p', 's.photoid', 'p.id')
          .select('s.imagekey', 'p.id', 'p.alt_text');
        for (const row of selected) {
          if (Object.hasOwn(slots, row.imagekey) && await photos.isUsable(db, row.id)) images[row.imagekey] = row.alt_text;
        }
      } catch (err) {
        console.error('site images: could not load:', err.message);
      }
      available = true;
    }
  } catch (err) {
    console.error('site text: could not load:', err.message);
  }
  if (editing && !req.session.siteTextToken) req.session.siteTextToken = crypto.randomBytes(32).toString('hex');
  if (editing || historyView) res.set('Cache-Control', 'private, no-store');
  res.locals.siteTextHistory = historyView;
  // siteText(): the saved text if there is one, else the default. Keys not in `defaults` return '' so a typo in a template can't show anything unexpected.
  res.locals.siteText = (key) => Object.hasOwn(defaults, key) ? (values[key] ?? defaults[key]) : '';
  // siteImage(): the chosen photo (served through /site-image/<key>) or the template's fallback image.
  res.locals.siteImage = (key, fallback) => Object.hasOwn(images, key)
    ? { ...fallback, src: `/site-image/${encodeURIComponent(key)}`, alt: images[key] }
    : fallback;
  res.locals.siteTextEditing = Boolean(editing);
  res.locals.siteTextAvailable = available;
  res.locals.siteTextToken = editing ? req.session.siteTextToken : '';
  //   Keeps ?edit=1 on links while editing, so admins stay in edit mode between pages.
  res.locals.siteTextLink = (href) => {
    if (!editing) return href;
    const url = new URL(href, 'http://local');
    url.searchParams.set('edit', '1');
    return url.pathname + url.search + url.hash;
  };
  next();
}

module.exports = { defaults, locals };
