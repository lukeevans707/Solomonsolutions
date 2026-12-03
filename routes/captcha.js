// GET /captcha/challenge: hands the inquiry form a fresh ALTCHA challenge
// (see lib/captcha.js for how the spam check works).
const express = require('express');
const rateLimit = require('express-rate-limit');
const { newChallenge } = require('../lib/captcha');

const router = express.Router();
// Rate limited per IP so a bot can't stockpile challenges to solve later.
router.get('/challenge', rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification requests. Please wait a minute and try again.' },
}), async (req, res) => {
  //   Every challenge must be unique, so browsers and proxies must never cache one.
  res.set('Cache-Control', 'no-store');
  //   Only serve over HTTPS (or on the developer's own machine): the widget's
  //   crypto needs a secure page, and it keeps the challenge from being tampered with.
  const local = ['localhost', '127.0.0.1', '::1'].includes(req.hostname) &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);
  if (!req.secure && !local) {
    return res.status(403).json({ error: 'Verification requires HTTPS. Use the secure website and try again.' });
  }
  try {
    res.json(await newChallenge());
  } catch (err) {
    console.error('Inquiry verification unavailable:', err.message);
    res.status(503).json({ error: 'Verification is unavailable. Please try again later.' });
  }
});

module.exports = router;
