#!/usr/bin/env bash
# Saves the Google OAuth client ID and secret into .env for local development.
#   bash scripts/set-google-env.sh
# The secret is typed hidden and never printed. Safe to run again: it replaces
# any existing GOOGLE_ lines. On AWS these values live in Secrets Manager
# (srca-0203/app), not in a .env file.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || cp .env.example .env

read -r -p "Google Client ID: " gid
read -r -s -p "Google Client secret (hidden): " gsecret
echo

if [ -z "$gid" ] || [ -z "$gsecret" ]; then
  echo "Both values are required. Nothing changed."
  exit 1
fi
case "$gid" in
  *.apps.googleusercontent.com) ;;
  *) echo "That Client ID doesn't end in .apps.googleusercontent.com. Nothing changed."; exit 1 ;;
esac

tmp=$(mktemp)
grep -v -E '^(GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|GOOGLE_CALLBACK_URL)=' .env > "$tmp" || true
printf 'GOOGLE_CLIENT_ID=%s\nGOOGLE_CLIENT_SECRET=%s\nGOOGLE_CALLBACK_URL=http://localhost:3000/auth/google/callback\n' \
  "$gid" "$gsecret" >> "$tmp"
mv "$tmp" .env
chmod 600 .env

if git check-ignore -q .env; then
  echo "Saved to .env (git-ignored ✓)"
else
  echo "WARNING: .env is NOT ignored by git. Don't commit it."
fi
grep -E '^GOOGLE_' .env | sed -E 's/^(GOOGLE_CLIENT_SECRET=).*/\1••••••••/'
