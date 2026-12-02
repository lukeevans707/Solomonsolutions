// The only place the site talks to Claude (Anthropic's AI). Every AI feature
// (inquiry triage, reply drafts, story drafts) goes through askJson() below.
//
// Rules this file enforces for all of them:
//   * Server only. The API key is read from process.env (loaded from AWS
//     Secrets Manager at startup, lib/secrets.js). It never reaches a browser.
//   * It never throws. A missing key, a timeout, an outage or a refusal comes
//     back as { ok: false, reason }, so a feature can fall back to "staff do it
//     by hand" and the site keeps working.
//   * Answers come back as JSON in a fixed shape (structured output), and the
//     calling feature still checks every field against its own allowed lists,
//     because the text the AI read was written by a stranger.
//   * It logs the reason for a failure and token counts, never what was said.
const Anthropic = require('@anthropic-ai/sdk');
const { PLACEHOLDER } = require('./secrets');

// One setting to change the model for every feature (ANTHROPIC_MODEL).
const DEFAULT_MODEL = 'claude-opus-5-5';
const TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS) || 30000;

let client = null;
let testClient = null;

const keyReady = () => Boolean(process.env.ANTHROPIC_API_KEY) && process.env.ANTHROPIC_API_KEY !== PLACEHOLDER;

/** True when the server has a key (or a test double), so AI features can run. */
const enabled = () => Boolean(testClient) || keyReady();

function getClient() {
  if (testClient) return testClient;
  // maxRetries 1: one quick retry for a network blip, then give up so a staff
  // member isn't left waiting on a spinner.
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: TIMEOUT_MS, maxRetries: 1 });
  return client;
}

/** For tests only: replace the Claude client with a fake. Pass null to undo. */
function useClientForTests(fake) { testClient = fake; }

// A short code for why a call failed. Staff see it; it never contains content.
function reasonFor(err) {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return 'timeout';
  if (err instanceof Anthropic.APIConnectionError) return 'network';
  if (err instanceof Anthropic.RateLimitError) return 'rate_limited';
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'auth';
  if (err instanceof Anthropic.BadRequestError) return 'bad_request';
  return 'api_error';
}

/**
 * Ask Claude for a JSON answer.
 *   feature   short name for the log ("triage")
 *   system    the instructions (ours, fixed)
 *   user      the content to work on (may contain stranger-written text)
 *   schema    JSON Schema of the answer
 *   effort    how hard to think: low | medium | high (low is plenty for sorting)
 * Returns { ok: true, data, usage, model } or { ok: false, reason }.
 */
async function askJson({ feature, system, user, schema, maxTokens = 2000, effort = 'low' }) {
  if (!enabled()) return { ok: false, reason: 'disabled' };
  const started = Date.now();
  try {
    const res = await getClient().messages.create({
      model: process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort, format: { type: 'json_schema', schema } },
    });
    if (res.stop_reason === 'refusal') return fail(feature, 'refusal', started);
    if (res.stop_reason === 'max_tokens') return fail(feature, 'truncated', started);
    const text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    let data;
    try { data = JSON.parse(text); } catch { return fail(feature, 'invalid', started); }
    const u = res.usage || {};
    console.log(`[ai] ${feature} ok in=${u.input_tokens} out=${u.output_tokens} ${Date.now() - started}ms`);
    return { ok: true, data, usage: u, model: res.model };
  } catch (err) {
    // The API's own error text says what it disliked (for example an unsupported
    // setting). It describes our request, not the visitor's words, so it is safe to log.
    console.error(`[ai] ${feature} api message: ${String((err && err.message) || '').slice(0, 300)}`);
    return fail(feature, reasonFor(err), started, err && err.status);
  }
}

function fail(feature, reason, started, status) {
  console.error(`[ai] ${feature} failed: ${reason}${status ? ` (HTTP ${status})` : ''} ${Date.now() - started}ms`);
  return { ok: false, reason };
}

// Visitors sometimes type their own email or phone number into a message. The
// AI never needs either, so they are replaced before anything is sent.
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const PHONE_RE = /\+?\d[\d\s().-]{6,}\d/g;
const redact = (text) => String(text == null ? '' : text).replace(EMAIL_RE, '[email address]').replace(PHONE_RE, '[phone number]');

module.exports = { askJson, enabled, useClientForTests, redact, DEFAULT_MODEL };
