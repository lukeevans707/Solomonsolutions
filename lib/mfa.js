// Multi-factor authentication (MFA) for staff sign-in.
//
// SRCA staff sign in with Google, so the second factor (a phone prompt, an
// authenticator code, a passkey or a security key) is Google's 2-Step
// Verification. SRCA never sees or stores a password or a code. What this file
// adds is a CHECK: after Google signs someone in, did they actually use a
// second factor?
//
// How we find out:
//   * When we send someone to Google, we ask for two extra claims in the ID
//     token (the OpenID Connect "claims" request parameter):
//       amr        "authentication methods references": how the person signed
//                  in to Google, e.g. ["mfa", "pwd", "tel"]. "mfa" means more
//                  than one factor was used.
//       auth_time  when they last signed in to Google.
//   * Google only returns amr when the Google Cloud project is published,
//     verified and has "Authentication strength claims" switched on
//     (Google Auth Platform > Settings > Advanced settings). Even then it "may
//     not be present even when requested". So there are THREE outcomes, not two:
//       confirmed  amr includes "mfa"
//       not-used   amr is there but has no "mfa" (password only)
//       unknown    Google sent no amr at all
//     https://developers.google.com/identity/siwg/security-bundle
//
// What we do with it depends on STAFF_MFA (env var or the app secret):
//   record   (default) Sign-in works as before. The result is kept in the
//            session, shown in the admin account panel and written to the
//            audit log, so admins can see who has 2-step turned on.
//   require  Anyone with staff portal access (admin, editor, viewer) is
//            refused unless the result is "confirmed". "unknown" is refused
//            too: if we let it through, an attacker could skip the check just
//            by Google not reporting it. Field agents are not covered (see
//            below).
//   off      Don't ask Google for the claims at all.
//
// LOCKOUT WARNING: turn on "require" only after the audit log shows
// "2-step: confirmed" for every admin. If Google isn't sending amr (an
// unverified app, or the setting is off), "require" refuses EVERY staff
// sign-in, including admins, and the only fix is changing STAFF_MFA back on
// the server. Changing it doesn't sign anyone out, but it does lock out the
// next sign-in.
//
// Why field agents are exempt: they work offline in the provinces for up to
// 30 days and protect the phone with a PIN (field app). A field-only account
// cannot open the admin portal or see donor data.

const MODES = ['off', 'record', 'require'];

// Roles that can open the staff portal (lib/auth.js AREAS.staff.roles).
// Checked by role, not by which login page was used: an admin who signs in
// through the field app can still open /admin, so they must pass too.
const COVERED_ROLES = ['admin', 'editor', 'viewer'];

// Sent as the OpenID Connect "claims" parameter on the Google sign-in URL.
// "essential" asks Google to include them; Google may still leave amr out.
const CLAIMS_REQUEST = JSON.stringify({
  id_token: { amr: { essential: true }, auth_time: { essential: true } },
});

// Text for the account panel and the audit log, so wording stays in one place.
const LABELS = {
  confirmed: 'confirmed by Google',
  'not-used': 'not used at this sign-in',
  unknown: 'not reported by Google',
  password: 'not used: reviewer password account',
};

function mode() {
  const value = String(process.env.STAFF_MFA || 'record').trim().toLowerCase();
  // A typo falls back to "record" rather than "require", so a bad setting
  // can never lock staff out by accident.
  return MODES.includes(value) ? value : 'record';
}

/** Extra query parameters for Google's sign-in URL. */
function authUrlParams() {
  return mode() === 'off' ? {} : { claims: CLAIMS_REQUEST };
}

/**
 * Reads the verified ID token payload (already signature-checked in
 * lib/auth.js) and returns 'confirmed', 'not-used' or 'unknown'.
 */
function statusFrom(payload) {
  const amr = payload && payload.amr;
  if (!Array.isArray(amr)) return 'unknown';
  return amr.includes('mfa') ? 'confirmed' : 'not-used';
}

/** May this person sign in, given their role and MFA result? */
function allows(role, status) {
  if (mode() !== 'require') return true;
  if (!COVERED_ROLES.includes(role)) return true;
  return status === 'confirmed';
}

function label(status) {
  return LABELS[status] || LABELS.unknown;
}

module.exports = { mode, authUrlParams, statusFrom, allows, label, CLAIMS_REQUEST, COVERED_ROLES };
