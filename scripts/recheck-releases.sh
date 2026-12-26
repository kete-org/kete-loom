#!/usr/bin/env bash
# Looks up every package in the SBOMs attached to the last 20 GitHub releases in the OSV malware list.
# Opens an issue titled $TITLE when one is reported as malicious, unless one is already open.
# Needs gh with GH_TOKEN. Exit codes: 0 nothing reported, 1 reported, or something could not be checked.
set -euo pipefail

check="$(dirname "$0")/../skills/sbom-supply-chain/scripts/sbom-check.js"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
checked=0 failed=0 bad=0

tags="$(gh release list --limit 20 --exclude-drafts --json tagName --jq '.[].tagName')"
for tag in $tags; do
  # Ask for the file list first, so a network failure is not mistaken for a release without an SBOM.
  names="$(gh release view "$tag" --json assets --jq '.assets[].name')"
  if ! grep -qx 'sbom.cdx.json' <<<"$names"; then echo "$tag: no SBOM attached"; continue; fi
  gh release download "$tag" --pattern sbom.cdx.json --output "$work/$tag.json"
  checked=$((checked + 1))
  if node "$check" "$work/$tag.json" --lookup >"$work/out" 2>&1; then echo "$tag: nothing reported"; continue; fi
  sed 's/^/    /' "$work/out"
  if grep -q 'REPORTED AS MALICIOUS' "$work/out"; then
    bad=1
    { echo "**$tag**"; echo; sed 's/^/    /' "$work/out"; echo; } >>"$work/report"
  else
    failed=1
  fi
done

if [ "$checked" = 0 ]; then echo "No release has an SBOM attached, so nothing was checked." >&2; exit 1; fi
if [ "$bad" = 1 ]; then
  open="$(gh issue list --state open --limit 200 --json title --jq '.[].title')"
  if ! grep -qxF "$TITLE" <<<"$open"; then
    printf '\nFind who installed it, rotate the secrets those machines could read, and release a fixed version.\n' >>"$work/report"
    gh issue create --title "$TITLE" --body-file "$work/report"
  fi
fi
exit $((bad || failed))
