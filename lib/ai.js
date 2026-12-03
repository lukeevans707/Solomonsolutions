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
const FALLBACK_MODEL = 'claude-sonnet-5-5';
const TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS) || 30000;
const CHECK_TIMEOUT_MS = 3000;
const CHECK_CACHE_MS = 30000;
const CHECK_FAILURE_CACHE_MS = 10000;

let client = null;
let testClient = null;
let clientKey = null;
let statusCache = null;

const keyReady = () => Boolean(process.env.ANTHROPIC_API_KEY) && process.env.ANTHROPIC_API_KEY !== PLACEHOLDER;

/** True when the server has a key (or a test double), so AI features can run. */
const enabled = () => Boolean(testClient) || keyReady();

function getClient() {
  if (testClient) return testClient;
  // maxRetries 1: one quick retry for a network blip, then give up so a staff
  // member isn't left waiting on a spinner.
  if (!client || clientKey !== process.env.ANTHROPIC_API_KEY) {
    clientKey = process.env.ANTHROPIC_API_KEY;
    client = new Anthropic({ apiKey: clientKey, timeout: TIMEOUT_MS, maxRetries: 1 });
  }
  return client;
}

/** For tests only: replace the Claude client with a fake. Pass null to undo. */
function useClientForTests(fake) { testClient = fake; statusCache = null; }

// A short code for why a call failed. Staff see it; it never contains content.
function reasonFor(err) {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return 'timeout';
  if (err instanceof Anthropic.APIConnectionError) return 'network';
  if (err instanceof Anthropic.RateLimitError) return 'rate_limited';
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'auth';
  if (err instanceof Anthropic.BadRequestError) return 'bad_request';
  return 'api_error';
}

/** Check authentication and model availability without generating content. */
async function availability() {
  if (!enabled()) return { ok: false, reason: 'disabled' };
  const key = testClient || process.env.ANTHROPIC_API_KEY;
  const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
  if (statusCache && statusCache.key === key && statusCache.model === model &&
      (statusCache.pending || statusCache.expires > Date.now())) return statusCache.pending || statusCache.result;

  const entry = { key, model };
  statusCache = entry;
  entry.pending = (async () => {
    const controller = new AbortController();
    let timer;
    try {
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => {
          resolve({ ok: false, reason: 'timeout' });
          controller.abort();
        }, CHECK_TIMEOUT_MS);
      });
      const check = Promise.resolve().then(() => getClient().models.retrieve(model, null, {
        timeout: CHECK_TIMEOUT_MS, maxRetries: 0, signal: controller.signal,
      })).then(() => ({ ok: true }), (err) => ({ ok: false, reason: reasonFor(err) }));
      const result = await Promise.race([check, timeout]);
      entry.result = result;
      entry.expires = Date.now() + (result.ok ? CHECK_CACHE_MS : CHECK_FAILURE_CACHE_MS);
      return result;
    } finally {
      clearTimeout(timer);
      entry.pending = null;
    }
  })();
  return entry.pending;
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
  // If the API rejects a request setting, step down to a plainer request rather
  // than failing the feature: full -> no effort setting -> no strict format
  // (we then ask for JSON in words and parse it). A missing model falls back
  // to FALLBACK_MODEL. Every answer is still checked by the calling feature.
  let model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
  let level = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    const params = { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] };
    if (level === 0) params.output_config = { effort, format: { type: 'json_schema', schema } };
    else if (level === 1) params.output_config = { format: { type: 'json_schema', schema } };
    else params.system = `${system}\n\nReply with ONLY one JSON object that matches this JSON Schema, with no other text:\n${JSON.stringify(schema)}`;
    try {
      const res = await getClient().messages.create(params);
      if (res.stop_reason === 'refusal') return fail(feature, 'refusal', started);
      if (res.stop_reason === 'max_tokens') return fail(feature, 'truncated', started);
      const text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      let data;
      try { data = JSON.parse(level === 2 ? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1) : text); } catch { return fail(feature, 'invalid', started); }
      const u = res.usage || {};
      console.log(`[ai] ${feature} ok in=${u.input_tokens} out=${u.output_tokens} ${Date.now() - started}ms model=${model} level=${level}`);
      return { ok: true, data, usage: u, model: res.model };
    } catch (err) {
      // The API's own error text says what it disliked. It describes our request,
      // not the visitor's words, so it is safe to log.
      console.error(`[ai] ${feature} api message (model=${model} level=${level}): ${String((err && err.message) || '').slice(0, 300)}`);
      if (err instanceof Anthropic.NotFoundError && model !== FALLBACK_MODEL) { model = FALLBACK_MODEL; continue; }
      if (err instanceof Anthropic.BadRequestError && level < 2) { level += 1; continue; }
      return fail(feature, reasonFor(err), started, err && err.status);
    }
  }
  return fail(feature, 'api_error', started);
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

module.exports = { askJson, enabled, availability, useClientForTests, redact, DEFAULT_MODEL };
