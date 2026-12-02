// Cache-busting for the website's own CSS and JS.
//
// Static files are cached by browsers for 7 days (see server.js). Without a
// changing URL, a phone can keep last week's stylesheet and show new pages
// with old styles (raw checkboxes, bullet lists). So templates link to
// /static/css/site.css?v=<fingerprint>, where the fingerprint is a short hash
// of the files' contents, computed once at startup. Any change to the files
// gives a new URL on the next deploy, and unchanged files keep their cache.
//
// The field app is not versioned this way: its service worker (field/public/sw.js)
// manages its own cache and bumps VERSION when files change.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function filesIn(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return filesIn(p);
    return /\.(css|js)$/.test(e.name) ? [p] : [];
  });
}

function computeAssetVersion() {
  const hash = crypto.createHash('sha1');
  for (const file of filesIn(PUBLIC_DIR).sort()) {
    hash.update(file.slice(PUBLIC_DIR.length));
    hash.update(fs.readFileSync(file));
  }
  return hash.digest('hex').slice(0, 10);
}

module.exports = { computeAssetVersion };
