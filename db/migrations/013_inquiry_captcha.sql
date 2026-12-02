-- A challenge can be accepted only once, even across app servers.
CREATE TABLE IF NOT EXISTS inquiry_captcha_used (
  signature TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS inquiry_captcha_used_expiry_idx ON inquiry_captcha_used (expires_at);
