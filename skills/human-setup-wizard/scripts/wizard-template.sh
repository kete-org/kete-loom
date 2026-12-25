#!/usr/bin/env bash
# Guided setup: walks a person through the steps only they can do.
# Run it as often as you like: finished stages are detected and skipped.
#   ./setup.sh           do what is missing
#   ./setup.sh --check   only report what is missing (exit 1 if anything is)
set -euo pipefail

ENV_FILE="${ENV_FILE:-.env}"
MODE=run
case "${1:-}" in
  '') ;;
  --check) MODE=check ;;
  *) echo "usage: $0 [--check]" >&2; exit 2 ;;
esac

# --- helpers: keep as they are ------------------------------------------------

MISSING=0
STAGE=0

die() { echo "Stopped: $*" >&2; exit 1; }

# stage "Title" check_function do_function
# The check decides, before and after: a stage is done when its check passes.
stage() {
  STAGE=$((STAGE + 1))
  if "$2"; then echo "[$STAGE/$STAGES] $1: already done"; return 0; fi
  if [ "$MODE" = check ]; then echo "[$STAGE/$STAGES] $1: missing"; MISSING=1; return 0; fi
  echo; echo "[$STAGE/$STAGES] $1"
  "$3"
  "$2" || die "\"$1\" still isn't complete. Fix it and run this again."
  echo "  Done."
}

pause() { printf '  %s Press Enter when done. ' "$1"; read -r _ || die "no more input"; echo; }

open_url() {
  case "$1" in https://*) ;; *) die "refusing to open $1" ;; esac
  echo "  Open: $1"
  [ -t 1 ] || return 0
  if command -v open >/dev/null 2>&1; then open "$1" || true
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 || true
  fi
}

# confirm_irreversible "What will happen" "word to type"
confirm_irreversible() {
  local answer
  echo "  This can't be undone: $1"
  printf '  Type "%s" to go ahead: ' "$2"
  read -r answer || die "no more input"
  [ "$answer" = "$2" ] || die "not confirmed, nothing was done"
}

env_get() {
  local line value=''
  [ -f "$ENV_FILE" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in "$1="*) value="${line#*=}" ;; esac
  done < "$ENV_FILE"
  case "$value" in \'*\') value="${value#\'}"; value="${value%\'}" ;; esac
  printf '%s' "$value"
}

env_has() { [ -n "$(env_get "$1")" ]; }

# Replaces the line in place or adds it. Other lines are left alone.
env_set() {
  local key="$1" value="$2" line tmp found=0
  case "$value" in
    *\'*|*$'\n'*) die "$key contains a quote or line break; add it to $ENV_FILE by hand" ;;
    *[!A-Za-z0-9_./:@%+,=-]*) value="'$value'" ;;
  esac
  [ ! -L "$ENV_FILE" ] || die "$ENV_FILE is a link; set ENV_FILE to the real file"
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && ! git check-ignore -q "$ENV_FILE"; then
    die "$ENV_FILE is not ignored by git. Add it to .gitignore first."
  fi
  tmp="$(umask 077; mktemp "$ENV_FILE.XXXXXX")"
  if [ -f "$ENV_FILE" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in
        "$key="*) [ "$found" = 1 ] || printf '%s=%s\n' "$key" "$value"; found=1 ;;
        *) printf '%s\n' "$line" ;;
      esac
    done < "$ENV_FILE" > "$tmp"
  fi
  [ "$found" = 1 ] || printf '%s=%s\n' "$key" "$value" >> "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# ask KEY "Prompt" 'pattern'   shown while typing
# ask_secret KEY "Prompt" 'pattern'   hidden while typing, never printed
ask() { _ask "$1" "$2" "${3:-.+}" ''; }
ask_secret() { _ask "$1" "$2" "${3:-.+}" -s; }
_ask() {
  local value
  while true; do
    printf '  %s: ' "$2"
    # shellcheck disable=SC2086
    IFS= read -r $4 value || die "no more input"
    [ -z "$4" ] || echo
    if [[ "$value" =~ ^($3)$ ]]; then break; fi
    echo "  That doesn't look right, try again." >&2
  done
  env_set "$1" "$value"
}

# Sends a stored value to the repository's GitHub Actions secrets through stdin.
github_secret() { env_get "$1" | gh secret set "$1"; }
github_has() { gh secret list --json name --jq '.[].name' | grep -qx "$1"; }

# --- stages: replace these examples -------------------------------------------

has_key() { env_has EXAMPLE_API_KEY; }
do_key() {
  open_url "https://example.com/settings/api-keys"
  pause "Create a key named \"local-dev\" with read access only."
  ask_secret EXAMPLE_API_KEY "Paste the key (it stays hidden)"
}

has_region() { env_has EXAMPLE_REGION; }
do_region() { ask EXAMPLE_REGION "Region, for example eu-west-1" '[a-z]+-[a-z]+-[0-9]+'; }

STAGES=2
stage "Example API key" has_key do_key
stage "Example region" has_region do_region

if [ "$MODE" = check ]; then exit "$MISSING"; fi
echo; echo "Setup complete."
