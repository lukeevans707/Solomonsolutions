const express = require('express');
const rateLimit = require('express-rate-limit');
const { newChallenge } = require('../lib/captcha');

const router = express.Router();
router.get('/challenge', rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification requests. Please wait a minute and try again.' },
}), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const local = ['localhost', '127.0.0.1', '::1'].includes(req.hostname) &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);
  if (!req.secure && !local) {
    return res.status(403).json({ error: 'Verification requires HTTPS. Use the secure website or contact us by email.' });
  }
  try {
    res.json(await newChallenge());
  } catch (err) {
    console.error('Inquiry verification unavailable:', err.message);
    res.status(503).json({ error: 'Verification is unavailable. Please try again later or contact us by email.' });
  }
});

module.exports = router;
